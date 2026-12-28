import { randomInt, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { Lecture, LectureConfig, LectureStore, LiveState } from './lectures';

const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const bucketName = 'lectura-decks';
export const newCode = () => Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join('');

export function createSupabaseStore(url: string, key: string): LectureStore {
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
  const bucket = db.storage.from(bucketName);
  async function call<T>(name: string, args: Record<string, string | number>): Promise<T> {
    const { data, error } = await db.rpc(name, args);
    if (error) throw error;
    return data as T;
  }
  return {
    async create(title, deck) {
      const id = randomUUID();
      const path = `${id}.pdf`;
      const { error: uploadError } = await bucket.upload(path, deck, { contentType: 'application/pdf', upsert: false });
      if (uploadError) throw uploadError;
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode();
        const { data, error } = await db.from('lectura_lectures').insert({ id, title, code }).select('id,title,code,closed_at').single();
        if (!error) return data as Lecture;
        if (error.code === '23505') continue;
        // A transport error may hide a committed insert. Do not delete a possibly referenced deck.
        if (/^[0-9A-Z]{5}$/.test(error.code ?? '')) await bucket.remove([path]);
        throw error;
      }
      await bucket.remove([path]);
      throw new Error('Could not allocate a lecture code.');
    },
    async join(actor, code) { return (await call<Lecture[]>('lectura_join', { p_student: actor, p_code: code }))[0] ?? null; },
    async history(actor) { return call<Lecture[]>('lectura_history', { p_actor: actor }); },
    async close(id) { return (await call<Lecture[]>('lectura_close', { p_id: id }))[0] ?? null; },
    async live(actor, id) { return (await call<LiveState[]>('lectura_live', { p_actor: actor, p_id: id }))[0] ?? null; },
    async setLive(id, page) { return (await call<LiveState[]>('lectura_set_live', { p_id: id, p_page: page }))[0] ?? null; },
    async deck(actor, id) {
      if (!await call<boolean>('lectura_deck_allowed', { p_actor: actor, p_id: id })) return null;
      const { data, error } = await bucket.download(`${id}.pdf`);
      if (error) throw error;
      return new Response(data);
    },
  };
}

export function configuredLectures(env: NodeJS.ProcessEnv): LectureConfig | undefined {
  if (env.LECTURA_PRIVATE_SESSIONS !== '1') return undefined;
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, LECTURA_LECTURER_TOKEN, LECTURA_STUDENT_TOKEN } = env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !LECTURA_LECTURER_TOKEN || !LECTURA_STUDENT_TOKEN ||
      !/^[\x21-\x7e]{24,256}$/.test(LECTURA_LECTURER_TOKEN) || !/^[\x21-\x7e]{24,256}$/.test(LECTURA_STUDENT_TOKEN) || LECTURA_LECTURER_TOKEN === LECTURA_STUDENT_TOKEN) {
    throw new Error('Private lecture sessions require a Supabase URL, a server secret, and two distinct test account keys (24+ characters).');
  }
  return { lecturerToken: LECTURA_LECTURER_TOKEN, studentToken: LECTURA_STUDENT_TOKEN, store: createSupabaseStore(SUPABASE_URL, SUPABASE_SECRET_KEY) };
}
