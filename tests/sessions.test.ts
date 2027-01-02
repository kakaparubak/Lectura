import { expect, test } from 'bun:test';
import type { AuthConfig } from '../server/auth';
import type { SavedBoard } from '../server/boards';
import type { AskModel, ChatTurn } from '../server/chat';
import type { SemanticSearch } from '../server/semantic-search';
import { createHandler } from '../server/app';
import type { Account, Guest } from '../server/session-identity';
import { createSessionsHandler, maxSessionDeckSize } from '../server/sessions';
import type { LiveUpdate, Session, SessionDeck, SessionsConfig } from '../server/sessions';
import { newerPosition } from '../src/live-session';

const ids = {
  first: '0448139f-1217-4a5d-86a1-e63e7ca4a830',
  second: 'f0ac91dc-22b1-4b50-88e2-cc0dafdb2a13',
};
const deckIds = { first: '791e13c3-5c9f-4b05-a537-231d56c4a67a', second: 'af759bd1-d02a-4939-af90-293ec1175d7e' };

function fixture(answer?: AskModel, semanticSearch?: SemanticSearch) {
  const accounts = new Map<string, Account>([
    ['owner', { id: 'owner', role: 'lecturer', approved: true }],
    ['other-owner', { id: 'other-owner', role: 'lecturer', approved: true }],
    [ids.second, { id: ids.second, role: 'lecturer', approved: false }],
    ['one', { id: 'one', role: 'student' }],
    ['two', { id: 'two', role: 'student' }],
    ['admin', { id: 'admin', role: 'admin' }],
  ]);
  const sessions = [
    { id: ids.first, title: 'Graph theory', closed_at: null as string | null, code: 'ABCD23', owner: 'owner', members: new Set<string>() },
    { id: ids.second, title: 'Algorithms', closed_at: null as string | null, code: 'EFGH45', owner: 'other-owner', members: new Set<string>() },
  ];
  const guests = new Map<string, Guest>();
  const decks = new Map<string, SessionDeck[]>([
    [ids.first, [{ id: deckIds.first, name: 'Graph theory.pdf', page_count: 4 }]],
    [ids.second, [{ id: deckIds.second, name: 'Algorithms.pdf', page_count: 5 }]],
  ]);
  const positions = new Map<string, LiveUpdate>();
  const boards = new Map<string, SavedBoard>();
  const chats = new Map<string, ChatTurn[]>();
  const canUseBoard = (student: string, session: string) => sessions.some(item => item.id === session && item.members.has(student));
  let uploadedPageCount: number | undefined;
  const summary = (session: typeof sessions[number]): Session => ({ id: session.id, title: session.title, closed_at: session.closed_at });
  const config: SessionsConfig = {
    chat: {
      answer,
      semanticSearch,
      store: {
        async read(actor, session, before) {
          if (!canUseBoard(actor.id, session)) return null;
          const turns = chats.get(`${session}/${actor.id}`) ?? [];
          return turns.filter(turn => before === undefined || turn.revision < before).slice(-40);
        },
        async append(actor, session, turn, revision) {
          if (!canUseBoard(actor.id, session)) return null;
          const key = `${session}/${actor.id}`;
          const turns = chats.get(key) ?? [];
          if ((turns.at(-1)?.revision ?? 0) !== revision) return 'conflict';
          const saved = { ...turn, revision: revision + 1 };
          chats.set(key, [...turns, saved]);
          return saved;
        },
      },
    },
    boards: {
      async read(actor, session) {
        return canUseBoard(actor.id, session) ? boards.get(`${session}/${actor.id}`) ?? { revision: 0, snapshot: null } : null;
      },
      async save(actor, session, revision, snapshot) {
        if (!canUseBoard(actor.id, session)) return null;
        const key = `${session}/${actor.id}`;
        if ((boards.get(key)?.revision ?? 0) !== revision) return 0;
        boards.set(key, { revision: revision + 1, snapshot });
        return revision + 1;
      },
    },
    identity: {
      async subject(token) { return accounts.has(token) || token === 'new' ? token : null; },
      async account(id) { return accounts.get(id) ?? null; },
      async register(id, role) {
        const existing = accounts.get(id);
        if (existing) return existing;
        const account = role === 'lecturer' ? { id, role, approved: false } as const : { id, role } as const;
        accounts.set(id, account);
        return account;
      },
      async approve(admin, id) {
        const target = accounts.get(id);
        if (accounts.get(admin)?.role !== 'admin' || target?.role !== 'lecturer') return null;
        const approved = { ...target, approved: true };
        accounts.set(id, approved);
        return approved;
      },
      async guest(token) {
        const guest = guests.get(token);
        return guest && !sessions.find(session => session.id === guest.sessionId)?.closed_at ? guest : null;
      },
    },
    store: {
      async create(actor, title, _file, pages) {
        uploadedPageCount = pages;
        const model = { id: crypto.randomUUID(), title, closed_at: null, code: 'TEST23', owner: actor.id, members: new Set<string>() };
        sessions.push(model);
        decks.set(model.id, [{ id: crypto.randomUUID(), name: `${title}.pdf`, page_count: pages }]);
        return { ...summary(model), code: model.code, participant_count: 0 };
      },
      async join(actor, code) {
        const session = sessions.find(item => item.code === code && !item.closed_at);
        if (!session) return null;
        session.members.add(actor.id);
        return summary(session);
      },
      async joinGuest(code, token, reuse) {
        const session = sessions.find(item => item.code === code && !item.closed_at);
        if (!session || (reuse && guests.get(token)?.sessionId !== session.id)) return null;
        if (!reuse) guests.set(token, { id: crypto.randomUUID(), role: 'guest', sessionId: session.id });
        return summary(session);
      },
      async history(actor) {
        const results = await Promise.all(sessions.map(session => config.store.read(actor, session.id)));
        return results.filter(session => session !== null);
      },
      async read(actor, id) {
        const session = sessions.find(item => item.id === id);
        if (!session) return null;
        if (actor.role === 'lecturer' && actor.approved && actor.id === session.owner) {
          const guestCount = Array.from(guests.values()).filter(guest => guest.sessionId === id).length;
          return { ...summary(session), code: session.closed_at ? null : session.code, participant_count: session.members.size + guestCount };
        }
        if ((actor.role === 'student' && session.members.has(actor.id)) || (actor.role === 'guest' && actor.sessionId === id && !session.closed_at)) return summary(session);
        return null;
      },
      async close(actor, id) {
        const session = sessions.find(item => item.id === id && item.owner === actor.id);
        if (!session) return null;
        session.closed_at ??= '2026-12-27T00:00:00Z';
        return summary(session);
      },
      async deck(actor, id, deckId) {
        if (!await config.store.read(actor, id) || (deckId && !decks.get(id)?.some(deck => deck.id === deckId))) return null;
        return new Response('fixture pdf');
      },
      async addDeck(actor, id, file, pages) {
        const session = await config.store.read(actor, id);
        if (!session || session.closed_at) return null;
        const deck = { id: crypto.randomUUID(), name: file.name, page_count: pages };
        decks.get(id)?.push(deck);
        return deck;
      },
      async live(actor, id) {
        const session = await config.store.read(actor, id);
        const catalog = decks.get(id);
        if (!session || !catalog?.length) return null;
        return { ...(positions.get(id) ?? { deck_id: catalog[0].id, page: 1, revision: 0 }), closed_at: session.closed_at, decks: catalog };
      },
      async setLive(actor, id, change) {
        const current = await config.store.live(actor, id);
        if (!current) return 'missing';
        if (current.closed_at || (positions.get(id)?.revision ?? 0) !== change.revision) return 'conflict';
        const deck = current.decks.find(item => item.id === change.deck_id);
        if (!deck || change.page > deck.page_count) return 'invalid';
        positions.set(id, { ...change, revision: change.revision + 1 });
        return 'updated';
      },
    },
  };
  const handler = createHandler(undefined, undefined, config);
  function call(path: string, token?: string, body?: FormData | object) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
    return handler(new Request(`http://localhost/api/lectures${path}`, {
      method: body ? 'POST' : 'GET', headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    }));
  }
  return { call, config, pageCount: () => uploadedPageCount };
}

test('missing archive migrations return a feature-specific response without exposing database details', async () => {
  const { call, config } = fixture();
  const missing = async () => { throw { code: 'PGRST202', message: 'private database metadata' }; };
  config.boards!.read = missing;
  config.chat!.store.read = missing;
  await call('/join', 'one', { code: 'ABCD23' });

  const board = await call(`/${ids.first}/board`, 'one');
  expect(board.status).toBe(503);
  expect(await board.json()).toEqual({ error: 'Saved whiteboards are not set up on this server.' });
  const chat = await call(`/${ids.first}/chat`, 'one');
  expect(chat.status).toBe(503);
  expect(await chat.json()).toEqual({ error: 'Chat storage is not set up on this server.' });
});

test('personal board snapshots survive End and are scoped to the authenticated Student and session', async () => {
  const { call } = fixture();
  const first = `/${ids.first}/board`;
  const second = `/${ids.second}/board`;
  const snapshot = { elements: [{ id: 'note', type: 'text', x: 2, y: 3, width: 5, height: 8, text: 'Private note' }], files: {} };
  const save = { revision: 0, snapshot };

  expect((await call(first)).status).toBe(401);
  expect((await call(first, 'owner')).status).toBe(403);
  expect((await call(first, 'admin', save)).status).toBe(403);
  const { token: guest } = await (await call('/guest', undefined, { code: 'ABCD23' })).json();
  expect((await call(first, guest)).status).toBe(403);
  expect((await call(first, guest, save)).status).toBe(403);
  expect((await call(first, 'one', save)).status).toBe(404);
  expect((await call('/join', 'one', { code: 'ABCD23' })).status).toBe(200);
  expect((await call('/join', 'one', { code: 'EFGH45' })).status).toBe(200);
  expect((await call('/join', 'two', { code: 'ABCD23' })).status).toBe(200);

  const empty = { revision: 0, snapshot: null };
  expect(await (await call(first, 'one')).json()).toEqual(empty);
  expect((await call(first, 'one', { ...save, student_id: 'two' })).status).toBe(400);
  expect((await call(first, 'one', { ...save, snapshot: { ...snapshot, elements: [{ ...snapshot.elements[0], type: 'embeddable' }] } })).status).toBe(400);
  expect((await call(first, 'one', { ...save, snapshot: { ...snapshot, elements: [{ ...snapshot.elements[0], text: 'é'.repeat(1024 * 1024) }] } })).status).toBe(413);
  const saved = await call(first, 'one', save);
  expect(saved.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await saved.json()).toEqual({ revision: 1 });
  expect(await (await call(first, 'two')).json()).toEqual(empty);
  expect(await (await call(second, 'one')).json()).toEqual(empty);
  expect((await call(second, 'two')).status).toBe(404);
  expect((await call(first, 'one', { ...save, snapshot: { elements: [], files: {} } })).status).toBe(409);
  expect((await call(`/${ids.first}/close`, 'owner', {})).status).toBe(200);
  expect(await (await call(first, 'one')).json()).toEqual({ revision: 1, snapshot });
  expect(await (await call(first, 'one', { revision: 1, snapshot: { elements: [], files: {} } })).json()).toEqual({ revision: 2 });
});

function pdfUpload(body: BlobPart | BlobPart[], name = 'slides.pdf') {
  const upload = new FormData();
  upload.set('title', 'Lecture');
  upload.set('deck', new File(Array.isArray(body) ? body : [body], name, { type: 'application/pdf' }));
  return upload;
}

function slidePdf(...texts: string[]) {
  const slides = texts.length ? texts : [''];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${slides.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${slides.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...slides.flatMap((slide, index) => {
      const stream = `BT /F1 14 Tf 20 120 Td (${slide}) Tj ET\n`;
      return [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}endstream`];
    }),
  ];
  let content = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = content.length;
    content += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const start = content.length;
  const rows = offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  return `${content}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
}

const onePagePdf = () => slidePdf();

test('semantic retrieval adds a correctly cited paraphrase match from a different slide', async () => {
  const { call, config } = fixture(async ({ sources }) => {
    const index = sources.findIndex(source => source.text.includes('Backpropagation'));
    if (index < 0) return { kind: 'insufficient', answer: 'No relevant text.', citations: [] };
    return { kind: 'lecture', answer: 'The material describes how weights are updated.',
      citations: [{ source: index + 1, quote: 'Backpropagation computes weight gradients.' }] };
  }, async (question, passages) => {
    expect(question).toBe('Bagaimana jaringan memperbaiki kesalahan prediksi?');
    expect(passages.some(passage => passage.text.includes('Confidential'))).toBe(false);
    return passages.map(passage => passage.text.includes('Backpropagation') ? 0.84 : 0.5);
  });
  const originalDeck = config.store.deck;
  let downloads = 0;
  config.store.deck = async (actor, session, deck) => {
    if (!await originalDeck(actor, session, deck)) return null;
    downloads++;
    return new Response(session === ids.first ? slidePdf('Course overview', 'Sorting algorithm', 'Backpropagation computes weight gradients.')
      : slidePdf('Confidential material'));
  };
  await call('/join', 'one', { code: 'ABCD23' });
  const response = await call(`/${ids.first}/chat`, 'one', { id: crypto.randomUUID(), revision: 0,
    question: 'Bagaimana jaringan memperbaiki kesalahan prediksi?', slide: { deck_id: deckIds.first, page: 1 } });
  expect(response.status).toBe(201);
  const reply = await response.json();
  expect(reply.citations).toEqual([{
    session_id: ids.first, deck_id: deckIds.first, deck_name: 'Graph theory.pdf', page_count: 4, page: 3,
    quote: 'Backpropagation computes weight gradients.',
  }]);
  expect(downloads).toBe(1);
  await call('/join', 'two', { code: 'ABCD23' });
  const repeat = await call(`/${ids.first}/chat`, 'two', { id: crypto.randomUUID(), revision: 0,
    question: 'Bagaimana jaringan memperbaiki kesalahan prediksi?', slide: { deck_id: deckIds.first, page: 1 } });
  expect(repeat.status).toBe(201);
  expect(downloads).toBe(1);
});

test('grounded chat prioritizes the marked slide, cites authorized history and resumes privately after End', async () => {
  const seen: Parameters<AskModel>[0][] = [];
  let mode: 'valid' | 'bad-source' | 'bad-quote' | 'offline' | 'general' = 'valid';
  const { call, config } = fixture(async input => {
    seen.push(input);
    if (mode === 'offline') throw new Error('Provider failed');
    if (mode === 'general') return { kind: 'general', answer: 'General explanation.', citations: [] };
    if (mode === 'bad-source') return { kind: 'lecture', answer: 'Invalid source.', citations: [{ source: 99, quote: 'Layer' }] };
    if (mode === 'bad-quote') return { kind: 'lecture', answer: 'Invalid quote.', citations: [{ source: 1, quote: 'Made up evidence' }] };
    return { kind: 'lecture', answer: 'Layer example from class.', citations: input.sources.map((source, index) =>
      ({ source: index + 1, quote: source.text })) };
  });
  const originalDeck = config.store.deck;
  config.store.deck = async (actor, session, deck) => await originalDeck(actor, session, deck)
    ? new Response(session === ids.first ? slidePdf('Layer one notes', 'Layer selected notes', 'Unrelated slide', '')
      : slidePdf('Layer archive notes', '', '', '', '')) : null;
  const chat = `/${ids.first}/chat`;
  const prompt = { id: crypto.randomUUID(), revision: 0, question: 'Explain the layer from class',
    includeHistory: true,
    slide: { deck_id: deckIds.first, page: 2 }, area: [[0, 0], [0.9, 0], [0.9, 0.8], [0, 0.8]] };
  expect((await call(chat)).status).toBe(401);
  expect((await call(chat, 'owner', prompt)).status).toBe(403);
  expect((await call(chat, 'admin')).status).toBe(403);
  const { token: guest } = await (await call('/guest', undefined, { code: 'ABCD23' })).json();
  expect((await call(chat, guest)).status).toBe(403);
  expect((await call(chat, 'two', prompt)).status).toBe(404);
  await call('/join', 'one', { code: 'ABCD23' });
  await call('/join', 'one', { code: 'EFGH45' });
  await call('/join', 'two', { code: 'ABCD23' });
  expect((await call(chat, 'one', { ...prompt, slide: { deck_id: deckIds.second, page: 1 } })).status).toBe(422);
  expect((await call(chat, 'one', { ...prompt, slide: { deck_id: deckIds.first, page: 5 } })).status).toBe(422);
  expect((await call(chat, 'one', { ...prompt, area: [[-1, 0], [0, 1], [1, 1]] })).status).toBe(400);
  const first = await call(chat, 'one', prompt);
  expect(first.status).toBe(201);
  const turn = await first.json();
  expect(seen[0].marked).toBe(true);
  expect(turn.citations.map((source: { deck_id: string; page: number; quote: string }) => [source.deck_id, source.page, source.quote])).toEqual([
    [deckIds.first, 2, 'Layer selected notes'],
    [deckIds.first, 1, 'Layer one notes'],
    [deckIds.second, 1, 'Layer archive notes'],
  ]);
  expect(await (await call(chat, 'one', prompt)).json()).toEqual(turn);
  expect(seen.length).toBe(1);
  expect((await call(chat, 'one', { ...prompt, id: crypto.randomUUID() })).status).toBe(409);
  expect(await (await call(chat, 'two')).json()).toEqual({ turns: [], available: true });
  expect(await (await call(`/${ids.second}/chat`, 'one')).json()).toEqual({ turns: [], available: true });
  await call(chat, 'two', { ...prompt, id: crypto.randomUUID() });
  expect(seen.at(-1)?.sources.every(source => source.session_id === ids.first)).toBe(true);
  expect(seen.at(-1)?.history).toEqual([]);
  const modelCalls = seen.length;
  const blank = await call(chat, 'two', { ...prompt, id: crypto.randomUUID(), revision: 1, area: [[0.85, 0.85], [1, 0.85], [1, 1]] });
  expect(blank.status).toBe(201);
  expect(await blank.json()).toMatchObject({ kind: 'insufficient', citations: [] });
  expect(seen.length).toBe(modelCalls);

  await call(`/${ids.first}/close`, 'owner', {});
  const history = await call(chat, 'one');
  expect(history.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await history.json()).toEqual({ turns: [turn], available: true });
  const followup = { ...prompt, id: crypto.randomUUID(), revision: 1, question: 'Explain this layer further' };
  mode = 'bad-source';
  expect((await call(chat, 'one', followup)).status).toBe(502);
  mode = 'bad-quote';
  expect((await call(chat, 'one', followup)).status).toBe(502);
  mode = 'offline';
  expect((await call(chat, 'one', followup)).status).toBe(502);
  expect(await (await call(chat, 'one')).json()).toEqual({ turns: [turn], available: true });
  mode = 'general';
  expect((await call(chat, 'one', followup)).status).toBe(201);
  expect(seen.at(-1)?.history).toEqual([{ question: turn.question, answer: turn.answer }]);
  const general = (await (await call(chat, 'one')).json()).turns.at(-1);
  expect(general.kind).toBe('general');
  expect(general.citations).toEqual([]);

  const handler = createHandler(undefined, undefined, { ...config, chat: { ...config.chat!, answer: undefined } });
  const response = await handler(new Request(`http://localhost/api/lectures${chat}`, { headers: { Authorization: 'Bearer one' } }));
  expect(await response.json()).toEqual({ turns: [turn, general], available: false });
  const { includeHistory: _, ...defaultPrompt } = prompt;
  expect((await call(chat, 'one', { ...defaultPrompt, id: crypto.randomUUID(), revision: 2 })).status).toBe(201);
  expect(seen.at(-1)?.sources.every(source => source.session_id === ids.first)).toBe(true);
  expect(seen.at(-1)?.history.some(item => item.answer === turn.answer)).toBe(false);
});

test('a verified cookie subject can read sessions without a browser bearer and cannot register roles', async () => {
  const { config } = fixture();
  const id = '00000000-0000-4000-8000-000000000123';
  await config.identity.register(id, 'student');
  const handler = createSessionsHandler(config);
  const request = (method: string) => new Request('http://localhost/api/lectures/me', {method, headers:{'Content-Type':'application/json'}});
  expect((await handler(request('GET'), '/me')).status).toBe(401);
  expect(await (await handler(request('GET'), '/me', { id, role: 'student' })).json()).toEqual({id, role:'student'});
  expect((await handler(request('POST'), '/register', { id, role: 'student' })).status).toBe(403);
});

test('demo login issues a secure cookie, enforces role and origin, and logs out', async () => {
  const { config } = fixture();
  const origin = 'https://preview.example';
  const password = 'disposable test fixture';
  const accounts: AuthConfig['accounts'] = [{ id: 'one', role: 'student', email:'one@example.test', hash: await Bun.password.hash(password, {algorithm:'argon2id',memoryCost:4096,timeCost:2}) }];
  const handler = createHandler(undefined, undefined, config, {accounts, origin});
  const call = (path: string, init?: RequestInit) => handler(new Request(origin + path, init));
  const login = (pass: string, from = origin) => call('/api/auth/login', {method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify({email:accounts[0].email,password:pass,role:'lecturer'})});
  expect((await login(password, 'https://other.example')).status).toBe(403);
  expect((await login('wrong')).status).toBe(401);
  const success = await login(password);
  expect(await success.json()).toEqual({email:accounts[0].email,role:'student'});
  const cookie = success.headers.get('set-cookie')!;
  for (const value of ['Secure','HttpOnly','SameSite=Strict']) expect(cookie).toContain(value);
  const Cookie = cookie.split(';')[0];
  expect((await call('/api/lectures/history',{headers:{Cookie}})).status).toBe(200);
  expect((await call('/api/lectures/join',{method:'POST',headers:{Cookie,Origin:'https://other.example'}})).status).toBe(403);
  expect((await call('/api/auth/logout',{method:'POST',headers:{Cookie,Origin:origin}})).status).toBe(204);
  expect((await call('/api/lectures/history',{headers:{Cookie}})).status).toBe(401);
});

test('account registration locks role and only Admin can approve a Lecturer', async () => {
  const { call, pageCount } = fixture();
  expect((await call('/me', 'bad-token')).status).toBe(401);
  expect(await (await call('/me', 'new')).json()).toBeNull();
  expect((await call('/register', 'new', { role: 'admin' })).status).toBe(400);
  expect(await (await call('/register', 'new', { role: 'lecturer' })).json()).toEqual({ id: 'new', role: 'lecturer', approved: false });
  expect((await call('/register', 'new', { role: 'student' })).status).toBe(409);
  expect((await call('', ids.second, pdfUpload(onePagePdf()))).status).toBe(403);
  expect((await call(`/lecturers/${ids.second}/approve`, 'owner', {})).status).toBe(403);
  expect(await (await call(`/lecturers/${ids.second}/approve`, 'admin', {})).json()).toEqual({ id: ids.second, role: 'lecturer', approved: true });
  expect((await call('', ids.second, pdfUpload(onePagePdf()))).status).toBe(201);
  expect(pageCount()).toBe(1);
});

test('session access is scoped to owner, enrolled Student, and a single active Guest session', async () => {
  const { call } = fixture();
  expect((await call(`/${ids.first}/deck`)).status).toBe(401);
  expect((await call(`/${ids.first}/deck`, 'one')).status).toBe(404);
  const studentJoin = { code: 'abcd23', actor: 'owner' };
  expect(await (await call('/join', 'one', studentJoin)).json()).not.toHaveProperty('code');
  expect((await call('/join', 'one', studentJoin)).status).toBe(200);
  expect(await (await call(`/${ids.first}/deck`, 'one')).text()).toBe('fixture pdf');
  expect((await call(`/${ids.first}/deck`, 'two')).status).toBe(404);
  expect((await call(`/${ids.second}`, 'one')).status).toBe(404);
  expect((await call(`/${ids.first}/deck`, 'other-owner')).status).toBe(404);
  expect((await call(`/${ids.first}/close`, 'other-owner', {})).status).toBe(404);
  expect((await call(`/${ids.first}/close`, 'one', {})).status).toBe(403);

  const response = await call('/guest', undefined, { code: 'ABCD23' });
  expect(response.status).toBe(201);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const guest = await response.json();
  expect(guest.lecture).not.toHaveProperty('code');
  expect(guest.token).toMatch(/^lg_[a-f0-9]{64}$/);
  expect((await call('/guest', guest.token, { code: 'ABCD23' })).status).toBe(201);
  expect((await call('/guest', guest.token, { code: 'EFGH45' })).status).toBe(404);
  expect((await call('/guest', `lg_${'0'.repeat(64)}`, { code: 'ABCD23' })).status).toBe(404);
  expect((await call('/history', guest.token)).status).toBe(403);
  expect((await call(`/${ids.first}/deck`, guest.token)).status).toBe(200);
  expect((await call(`/${ids.second}/deck`, guest.token)).status).toBe(404);
  expect(await (await call(`/${ids.first}`, 'owner')).json()).toHaveProperty('participant_count', 2);

  expect((await call(`/${ids.first}/close`, 'owner', {})).status).toBe(200);
  expect((await call('/join', 'two', { code: 'ABCD23' })).status).toBe(404);
  expect((await call('/guest', undefined, { code: 'ABCD23' })).status).toBe(404);
  expect((await call(`/${ids.first}/deck`, guest.token)).status).toBe(401);
  expect((await call(`/${ids.first}/deck`, 'one')).status).toBe(200);
  const history: Session[] = await (await call('/history', 'one')).json();
  expect(history.map(item => item.id)).toEqual([ids.first]);
  expect(history[0].closed_at).not.toBeNull();
});

test('account session uploads reject corrupt PDFs, PPTX and overflow before creating a session', async () => {
  const { call, pageCount } = fixture();
  const pdf = onePagePdf();
  expect((await call('', 'owner', pdfUpload('%PDF-1.7\nbroken'))).status).toBe(400);
  expect((await call('', 'owner', pdfUpload(pdf, 'slides.pptx'))).status).toBe(400);
  expect((await call('', 'owner', pdfUpload([new Uint8Array(maxSessionDeckSize + 1)]))).status).toBe(413);
  expect(pageCount()).toBeUndefined();
});

test('adding a deck preserves live state, and live writes validate owner, membership, bounds and revision', async () => {
  const { call } = fixture();
  const path = `/${ids.first}`;
  const first = { deck_id: deckIds.first, page: 3, revision: 0 };
  await call('/join', 'one', { code: 'ABCD23' });
  await call('/join', 'two', { code: 'EFGH45' });
  expect(await (await call(`${path}/live`, 'one')).json()).toMatchObject({ page: 1, revision: 0 });
  expect((await call(`${path}/live`, 'two')).status).toBe(404);
  expect((await call(`${path}/live`, 'one', first)).status).toBe(403);
  expect((await call(`${path}/live`, 'other-owner', first)).status).toBe(404);
  expect((await call(`${path}/live`, 'owner', { ...first, page: 0 })).status).toBe(400);
  expect((await call(`${path}/live`, 'owner', { ...first, page: 6 })).status).toBe(422);
  expect((await call(`${path}/live`, 'owner', { ...first, deck_id: deckIds.second })).status).toBe(422);
  expect((await call(`${path}/decks`, 'other-owner', pdfUpload(onePagePdf()))).status).toBe(404);
  expect((await call(`${path}/decks`, 'one', pdfUpload(onePagePdf()))).status).toBe(403);
  expect((await call(`${path}/live`, 'owner', first)).status).toBe(200);
  expect((await call(`${path}/live`, 'owner', first)).status).toBe(409);
  const add = await call(`${path}/decks`, 'owner', pdfUpload(onePagePdf(), 'Examples.pdf'));
  expect(add.status).toBe(201);
  const extra: SessionDeck = await add.json();
  const beforeSwitch = await (await call(`${path}/live`, 'one')).json();
  expect(beforeSwitch).toMatchObject({ deck_id: deckIds.first, page: 3, revision: 1 });
  expect(beforeSwitch.decks).toContainEqual(extra);
  expect((await call(`${path}/decks/${extra.id}`, 'two')).status).toBe(404);
  expect((await call(`${path}/decks/${deckIds.second}`, 'one')).status).toBe(404);
  expect((await call(`${path}/decks/${extra.id}`, 'one')).status).toBe(200);
  expect((await call(`${path}/live`, 'owner', { deck_id: extra.id, page: 1, revision: 1 })).status).toBe(200);
  expect(await (await call(`${path}/live`, 'one')).json()).toMatchObject({ deck_id: extra.id, page: 1, revision: 2 });
  expect(await (await call(`/${ids.second}/live`, 'two')).json()).toMatchObject({ deck_id: deckIds.second, page: 1, revision: 0 });

  const guest = await (await call('/guest', undefined, { code: 'ABCD23' })).json();
  expect((await call(`${path}/live`, guest.token)).status).toBe(200);
  expect((await call(`/${ids.second}/live`, guest.token)).status).toBe(404);
  await call(`${path}/close`, 'owner', {});
  expect((await call(`${path}/live`, 'owner', { ...first, revision: 2 })).status).toBe(409);
  expect((await call(`${path}/decks`, 'owner', pdfUpload(onePagePdf()))).status).toBe(409);
  expect((await call(`${path}/live`, guest.token)).status).toBe(401);
  expect(await (await call(`${path}/live`, 'one')).json()).toMatchObject({ deck_id: extra.id, page: 1, revision: 2, closed_at: expect.any(String) });
  expect((await call(`${path}/decks/${extra.id}`, 'one')).status).toBe(200);
});

test('client preserves added decks, ignores stale positions and treats End as terminal', () => {
  const first = { deck_id: deckIds.first, page: 2, revision: 3, closed_at: null, decks: [] };
  const added = { ...first, decks: [{ id: 'new', name: 'Extra.pdf', page_count: 3 }] };
  expect(newerPosition(added, first)).toEqual(added);
  expect(newerPosition(added, { ...first, revision: 1, page: 1 })).toEqual(added);
  const ended = { ...added, closed_at: '2026-12-27T00:00:00Z' };
  expect(newerPosition(added, ended)).toEqual(ended);
  expect(newerPosition(ended, { ...added, revision: 4 })).toEqual(ended);
});
