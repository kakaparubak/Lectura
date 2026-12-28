import { useEffect, useRef, useState } from 'react';
import type { LivePosition, SessionDeck } from '../server/sessions';
import { requestSession, SessionError } from './session-api';

export type LiveSession = { id: string; token: string; role: 'lecturer' | 'student' | 'guest'; title?: string };
export type SlidePosition = Pick<LivePosition, 'deck_id' | 'page'>;
export type Connection = 'connecting' | 'connected' | 'reconnecting' | 'unavailable';
type LiveView = { id: string; connection: Connection; position?: LivePosition };

export function newerPosition(previous: LivePosition | undefined, next: LivePosition): LivePosition {
  if (previous?.closed_at || (previous && next.revision < previous.revision)) return previous;
  // Adding a deck does not move the live slide or advance its revision.
  if (previous && previous.decks.length > next.decks.length) return { ...next, decks: previous.decks };
  return next;
}

function accessLost(error: unknown) {
  return error instanceof SessionError && [401, 403, 404].includes(error.status);
}

export function useLiveSession(session?: LiveSession) {
  const [view, setView] = useState<LiveView>();
  const [retry, setRetry] = useState(0);
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState('');
  const write = useRef<AbortController | undefined>(undefined);
  const id = session?.id;
  const token = session?.token;
  const current = view?.id === id ? view : undefined;
  const closed = !!current?.position?.closed_at;

  useEffect(() => {
    if (!id) setView(undefined);
    setWriteError('');
    setWriting(false);
    return () => { write.current?.abort(); write.current = undefined; };
  }, [id, token]);

  useEffect(() => {
    if (!id || !token || closed) return;
    const sessionId = id;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    let stopped = false;

    async function poll() {
      if (polling || stopped || controller.signal.aborted || document.visibilityState === 'hidden') return;
      polling = true;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
        const response = await requestSession(`/${sessionId}/live`, token, undefined, signal);
        const next: LivePosition = await response.json();
        stopped = !!next.closed_at;
        if (!controller.signal.aborted) setView(old => ({ id: sessionId, connection: 'connected', position: newerPosition(old?.id === sessionId ? old.position : undefined, next) }));
      } catch (error) {
        if (controller.signal.aborted) return;
        stopped = accessLost(error);
        setView(old => stopped ? { id: sessionId, connection: 'unavailable' } : {
          id: sessionId, connection: 'reconnecting', position: old?.id === sessionId ? old.position : undefined,
        });
      } finally {
        polling = false;
        if (!stopped && !controller.signal.aborted && document.visibilityState === 'visible') timer = setTimeout(poll, 1000);
      }
    }

    const wake = () => { clearTimeout(timer); void poll(); };
    wake();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      controller.abort(); clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [id, token, closed, retry]);

  async function setLive(next: SlidePosition) {
    const position = current?.position;
    if (!id || !token || session?.role !== 'lecturer' || !position || closed || current.connection !== 'connected' || write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setWriting(true);
    setWriteError('');
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
      const response = await requestSession(`/${id}/live`, token, { ...next, revision: position.revision }, signal);
      const updated: LivePosition = await response.json();
      if (!controller.signal.aborted) setView(old => ({ id, connection: 'connected', position: newerPosition(old?.id === id ? old.position : undefined, updated) }));
    } catch (error) {
      if (!controller.signal.aborted) {
        setWriteError(error instanceof SessionError ? error.message : 'Could not change the live slide.');
        setView(old => old?.id === id && !old.position?.closed_at ? { ...old, connection: 'reconnecting' } : old);
        setRetry(value => value + 1);
      }
    } finally {
      if (write.current === controller) { write.current = undefined; setWriting(false); }
    }
  }

  return { position: current?.position, connection: current?.connection ?? 'connecting', setLive, writing, writeError };
}

export function useSessionDeck(session?: LiveSession, deck?: SessionDeck) {
  const [result, setResult] = useState<{ key: string; file?: File; error?: string }>();
  const [retry, setRetry] = useState(0);
  const id = session?.id;
  const token = session?.token;
  const deckId = deck?.id;
  const name = deck?.name;
  const key = id && deckId ? `${id}/${deckId}` : undefined;
  const loadedKey = result?.file ? result.key : undefined;

  useEffect(() => {
    if (!key || !token || !name || loadedKey === key) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    void requestSession(`/${id}/decks/${deckId}`, token, undefined, signal)
      .then(response => response.blob())
      .then(blob => { if (!controller.signal.aborted) setResult({ key, file: new File([blob], name, { type: 'application/pdf' }) }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key, error: 'Could not load this deck.' }); });
    return () => controller.abort();
  }, [key, id, deckId, name, token, retry, loadedKey]);

  return { file: result?.key === key ? result?.file : undefined, error: result?.key === key ? result?.error : undefined,
    retry: () => { setResult(undefined); setRetry(value => value + 1); } };
}
