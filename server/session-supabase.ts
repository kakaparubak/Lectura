import { createHash, randomUUID } from 'node:crypto';
import { AuthApiError, createClient } from '@supabase/supabase-js';
import type { Account, Guest, Principal } from './session-identity';
import type { LivePosition, LiveResult, Session, SessionDeck, SessionsConfig } from './sessions';
import type { Lasso, ProjectorState, Question } from './questions';
import type { BoardSnapshot, SavedBoard } from './boards';
import type { AskModel, ChatTurn } from './chat';
import type { Citation } from './lecture-material';
import { configuredLectureAi } from './lecture-ai';
import { createSemanticSearch } from './semantic-search';
import type { SemanticSearch } from './semantic-search';
import { newCode } from './supabase';

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const scope = (actor: Principal) => ({ p_actor: actor.id, p_role: actor.role });
const first = <T>(rows: T[]) => rows[0] ?? null;

export function configuredSessions(env: NodeJS.ProcessEnv): SessionsConfig | undefined {
  if (env.LECTURA_ACCOUNT_SESSIONS !== '1') return undefined;
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error('Account sessions require SUPABASE_URL and a server-only SUPABASE_SECRET_KEY.');
  const directory = env.LECTURA_AI_EMBEDDING_DIR?.trim();
  return createAccountSessions(SUPABASE_URL, SUPABASE_SECRET_KEY, configuredLectureAi(env),
    directory ? createSemanticSearch(directory) : undefined);
}

export function createAccountSessions(url: string, key: string, answer?: AskModel, semanticSearch?: SemanticSearch): SessionsConfig {
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
  const bucket = db.storage.from('lectura-session-decks');

  async function call<T>(name: string, args: Record<string, string | number | boolean | Lasso | BoardSnapshot | Citation[] | null>): Promise<T> {
    const { data, error } = await db.rpc(name, args);
    if (error) throw error;
    return data as T;
  }

  return {
    chat: {
      answer,
      semanticSearch,
      store: {
        read(actor, session, before) {
          return call<ChatTurn[] | null>('lectura_chat_read', { p_student: actor.id, p_session: session, p_before: before ?? null });
        },
        async append(actor, session, turn, revision) {
          const result = await call<Partial<ChatTurn> | null>('lectura_chat_append', {
            p_student: actor.id, p_session: session, p_revision: revision, p_id: turn.id,
            p_question: turn.question, p_answer: turn.answer, p_kind: turn.kind, p_citations: turn.citations,
          });
          return result === null ? null : result.id ? result as ChatTurn : 'conflict';
        },
      },
    },
    boards: {
      async read(actor, session) {
        return first(await call<SavedBoard[]>('lectura_board_read', { p_student: actor.id, p_session: session }));
      },
      save(actor, session, revision, snapshot) {
        return call<number | null>('lectura_board_save', {
          p_student: actor.id, p_session: session, p_revision: revision, p_snapshot: snapshot,
        });
      },
    },
    questions: {
      async list(actor, session) {
        if (!first(await call<Session[]>('lectura_session_read', { ...scope(actor), p_id: session }))) return null;
        return call<Question[]>('lectura_question_list', { ...scope(actor), p_session: session });
      },
      async submit(actor, session, input) {
        let name = null;
        if (!input.anonymous) {
          // Identity originates from Auth, never the submitted payload or an email fallback.
          const { data, error } = await db.auth.admin.getUserById(actor.id);
          if (error) throw error;
          const google = data.user?.identities?.find(item => item.provider === 'google');
          const display: unknown = google?.identity_data?.full_name ?? google?.identity_data?.name;
          if (typeof display === 'string') name = Array.from(display.trim().replace(/[\u0000-\u001f\u007f]/g, '')).slice(0, 120).join('') || null;
        }
        return call('lectura_question_submit', { p_actor: actor.id, p_session: session, p_id: input.id, p_body: input.body,
          p_anonymous: input.anonymous, p_name: name, p_deck: input.deck_id, p_page: input.page, p_lasso: input.lasso });
      },
      change(actor, session, id, action, revision, body) {
        return call('lectura_question_change', { ...scope(actor), p_session: session, p_id: id, p_action: action, p_revision: revision, p_body: body });
      },
      async projector(actor, session) {
        return first(await call<ProjectorState[]>('lectura_projector_read', { p_actor: actor.id, p_session: session }));
      },
      async author(admin, session, id) {
        return first(await call<{ author_id: string }[]>('lectura_question_author', { p_admin: admin, p_session: session, p_id: id }));
      },
    },
    identity: {
      async subject(token) {
        const { data, error } = await db.auth.getUser(token);
        if (error) {
          if (error instanceof AuthApiError && [400, 401, 403, 422].includes(error.status)) return null;
          throw error;
        }
        const user = data.user;
        return user && !user.is_anonymous && user.identities?.some(item => item.provider === 'google') ? user.id : null;
      },
      async account(id) {
        const { data, error } = await db.from('lectura_accounts').select('id,role,approved').eq('id', id).maybeSingle();
        if (error) throw error;
        return data as Account | null;
      },
      async register(id, role) {
        const [account] = await call<Account[]>('lectura_register_account', { p_id: id, p_role: role });
        if (!account) throw new Error('Account registration failed.');
        return account;
      },
      async approve(adminId, lecturerId) {
        return first(await call<Account[]>('lectura_approve_lecturer', { p_admin: adminId, p_lecturer: lecturerId }));
      },
      async guest(token) {
        const guest = first(await call<{ id: string; session_id: string }[]>('lectura_guest_identity', { p_hash: tokenHash(token) }));
        return guest ? { role: 'guest', id: guest.id, sessionId: guest.session_id } satisfies Guest : null;
      },
    },
    store: {
      async create(actor, title, file, pageCount) {
        const id = randomUUID();
        const deckId = randomUUID();
        const path = `${id}/${deckId}.pdf`;
        const { error: uploadError } = await bucket.upload(path, file, { contentType: 'application/pdf', upsert: false });
        if (uploadError) throw uploadError;
        for (let attempt = 0; attempt < 5; attempt++) {
          const { data, error } = await db.rpc('lectura_session_create', {
            p_id: id, p_owner: actor.id, p_title: title, p_code: newCode(), p_deck: deckId, p_pages: pageCount,
          });
          if (!error) {
            const session = first(data as Session[]);
            if (!session) await bucket.remove([path]);
            return session;
          }
          if (error.code === '23505') continue;
          // The database can commit before a network failure is reported. Keep any potentially referenced object.
          if (/^[0-9A-Z]{5}$/.test(error.code ?? '')) await bucket.remove([path]);
          throw error;
        }
        await bucket.remove([path]);
        throw new Error('Could not allocate a session code.');
      },
      async join(actor, code) {
        return first(await call<Session[]>('lectura_session_join', { p_student: actor.id, p_code: code }));
      },
      async joinGuest(code, token, reuse) {
        return first(await call<Session[]>('lectura_session_join_guest', { p_code: code, p_hash: tokenHash(token), p_reuse: reuse }));
      },
      history(actor) {
        return call<Session[]>('lectura_session_read', { ...scope(actor), p_id: null });
      },
      async read(actor, id) {
        return first(await call<Session[]>('lectura_session_read', { ...scope(actor), p_id: id }));
      },
      async close(actor, id) {
        return first(await call<Session[]>('lectura_session_close', { p_owner: actor.id, p_id: id }));
      },
      async deck(actor, id, deckId) {
        const deck = first(await call<{ storage_path: string }[]>('lectura_session_deck_path', { ...scope(actor), p_id: id, p_deck: deckId ?? null }));
        if (!deck) return null;
        const { data, error } = await bucket.download(deck.storage_path);
        if (error) throw error;
        return new Response(data);
      },
      async addDeck(actor, id, file, pageCount) {
        const deckId = randomUUID();
        const path = `${id.toLowerCase()}/${deckId}.pdf`;
        const { error: uploadError } = await bucket.upload(path, file, { contentType: 'application/pdf', upsert: false });
        if (uploadError) throw uploadError;
        const name = Array.from(file.name.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, 255).join('') || 'Lecture.pdf';
        const { data, error } = await db.rpc('lectura_session_add_deck', {
          p_owner: actor.id, p_id: id, p_deck: deckId, p_name: name, p_pages: pageCount,
        });
        // Preserve objects when a transport failure leaves the database outcome unknown.
        if (error && !/^[0-9A-Z]{5}$/.test(error.code ?? '')) throw error;
        const deck = error ? null : first(data as SessionDeck[]);
        if (!deck) await bucket.remove([path]);
        if (error) throw error;
        return deck;
      },
      async live(actor, id) {
        return first(await call<LivePosition[]>('lectura_session_live', { ...scope(actor), p_id: id }));
      },
      setLive(actor, id, update) {
        return call<LiveResult>('lectura_session_set_live', {
          p_owner: actor.id, p_id: id, p_deck: update.deck_id, p_page: update.page, p_revision: update.revision,
        });
      },
    },
  };
}
