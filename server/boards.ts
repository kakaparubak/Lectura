import type { Student } from './session-identity';
import { jsonTooLarge, readBoundedJson } from './request-json';

export type BoardSnapshot = {
  elements: Record<string, unknown>[];
  files: Record<string, unknown>;
};
export type SavedBoard = { revision: number; snapshot: BoardSnapshot | null };

export interface BoardStore {
  read(actor: Student, session: string): Promise<SavedBoard | null>;
  save(actor: Student, session: string, revision: number, snapshot: BoardSnapshot): Promise<number | null>;
}

const maxBytes = 2 * 1024 * 1024;
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,100}$/.test(value) &&
  !Object.hasOwn(Object.prototype, value) && value !== 'prototype';
const types = new Set(['rectangle', 'diamond', 'ellipse', 'text', 'line', 'arrow', 'freedraw', 'image', 'frame']);
const rasterData = /^data:(image\/(?:png|jpeg|gif|webp|bmp|ico|x-icon));base64,([A-Za-z0-9+/]+={0,2})$/;

function validSnapshot(value: unknown): value is BoardSnapshot {
  if (!object(value) || Object.keys(value).length !== 2 || !Array.isArray(value.elements) ||
      value.elements.length > 2000 || !object(value.files)) return false;
  const images = new Set<string>();
  const elements = new Set<string>();
  for (const element of value.elements) {
    if (!object(element) || !id(element.id) || elements.has(element.id) ||
        typeof element.type !== 'string' || !types.has(element.type)) return false;
    if (![element.x, element.y, element.width, element.height].every(number => typeof number === 'number' && Number.isFinite(number))) return false;
    if (element.type === 'image') {
      if (!id(element.fileId) || !Object.hasOwn(value.files, element.fileId)) return false;
      images.add(element.fileId);
    }
    elements.add(element.id);
  }
  if (images.size !== Object.keys(value.files).length) return false;
  for (const key of images) {
    const file = value.files[key];
    if (!object(file) || file.id !== key || typeof file.dataURL !== 'string' ||
        rasterData.exec(file.dataURL)?.[1] !== file.mimeType || typeof file.mimeType !== 'string' ||
        typeof file.created !== 'number' || !Number.isFinite(file.created)) return false;
  }
  return true;
}

export async function handleBoard(request: Request, actor: Student, session: string, store: BoardStore) {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
  const missing = () => json({ error: 'Session not found or unavailable.' }, 404);
  if (request.method === 'GET') {
    const board = await store.read(actor, session);
    return board ? json(board) : missing();
  }
  if (request.method !== 'POST') return missing();
  const body = await readBoundedJson(request, maxBytes);
  if (body === jsonTooLarge) return json({ error: 'The whiteboard snapshot must be 2 MiB or smaller.' }, 413);
  if (!object(body) || Object.keys(body).length !== 2 || typeof body.revision !== 'number' ||
      !Number.isInteger(body.revision) || body.revision < 0 || body.revision >= 2_147_483_647 ||
      !validSnapshot(body.snapshot)) return json({ error: 'Could not save this whiteboard. Use standard shapes, text, drawing tools or raster images.' }, 400);
  const revision = await store.save(actor, session, body.revision, body.snapshot);
  if (revision === null) return missing();
  if (revision === 0) return json({ error: 'A newer board was saved in another tab. Leave the class and reopen it from History to load that board.' }, 409);
  return json({ revision });
}
