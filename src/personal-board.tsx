import { useEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import type { Excalidraw } from '@excalidraw/excalidraw';
import type { SavedBoard } from '../server/boards';
import type { LiveSession } from './live-session';
import { requestSession, SessionError } from './session-api';

type BoardProps = ComponentProps<typeof Excalidraw>;
type Board = Parameters<NonNullable<BoardProps['excalidrawAPI']>>[0];
type Elements = ReturnType<Board['getSceneElements']>;
type InitialData = NonNullable<BoardProps['initialData']>;
type BoardState = { revision: number; initialData: InitialData };

const fingerprint = (elements: Elements) => elements.filter(element => !element.isDeleted)
  .map(element => `${element.id}:${element.version}:${element.versionNonce}`).join('|');

export function usePersonalBoard(session?: LiveSession) {
  const path = session && `/${session.id}/board`;
  const token = session?.token;
  const [loaded, setLoaded] = useState<{ path: string; token: string; state?: BoardState; error?: string; canUseTemporary?: boolean }>();
  const [temporary, setTemporary] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState(false);
  const saved = useRef('');
  const changed = useRef('');
  const pending = useRef<AbortController | undefined>(undefined);
  const current = loaded && loaded.path === path && loaded.token === token ? loaded : undefined;

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(undefined);
    setTemporary(false);
    setSaving(false);
    setDirty(false);
    setSaveError('');
    setConflict(false);
    if (!path || !token) return;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
    void requestSession(path, token, undefined, signal).then(response => response.json() as Promise<SavedBoard>).then(board => {
      if (controller.signal.aborted) return;
      const elements = (board.snapshot?.elements ?? []) as unknown as Elements;
      saved.current = changed.current = fingerprint(elements);
      const files = board.snapshot?.files as ReturnType<Board['getFiles']> | undefined;
      setLoaded({ path, token, state: { revision: board.revision, initialData: { elements, files, scrollToContent: elements.length > 0 } } });
    }).catch(cause => {
      if (controller.signal.aborted) return;
      const canUseTemporary = !(cause instanceof SessionError && [401, 403, 404].includes(cause.status));
      setLoaded({ path, token, canUseTemporary,
        error: cause instanceof SessionError ? cause.message : 'Could not load your whiteboard. Try again.' });
    });
    return () => {
      controller.abort();
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [path, token, retry]);

  useEffect(() => {
    if (!dirty || (!current?.state && !temporary)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, current?.state, temporary]);

  function observe(elements: Elements) {
    if (!current?.state && !temporary) return;
    changed.current = fingerprint(elements);
    setDirty(changed.current !== saved.current);
  }

  async function save(board: Board) {
    if (!current?.state || conflict || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setSaveError('');
    try {
      const elements = board.getSceneElements();
      const submitted = fingerprint(elements);
      const files = board.getFiles();
      const attached = Object.fromEntries(elements.flatMap(element =>
        element.type === 'image' && element.fileId && files[element.fileId] ? [[element.fileId, files[element.fileId]]] : []));
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      const response = await requestSession(current.path, current.token, {
        revision: current.state.revision, snapshot: { elements, files: attached },
      }, signal);
      const { revision } = await response.json() as { revision: number };
      if (controller.signal.aborted) return;
      saved.current = submitted;
      setDirty(changed.current !== submitted);
      setLoaded({ ...current, state: { ...current.state, revision } });
    } catch (error) {
      if (controller.signal.aborted) return;
      setConflict(error instanceof SessionError && error.status === 409);
      setSaveError(error instanceof SessionError ? error.message : 'Could not save your whiteboard. Try again.');
    } finally {
      if (pending.current === controller) {
        pending.current = undefined;
        setSaving(false);
      }
    }
  }

  return { current, dirty, saving, conflict, saveError, observe, save, temporary: temporary && !!current?.error,
    useTemporary: () => {
      saved.current = changed.current = '';
      setTemporary(true);
    },
    retry: () => setRetry(value => value + 1) };
}
