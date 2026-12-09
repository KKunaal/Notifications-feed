import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { errorText } from './api';

export type AsyncState<T> = {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
};

/** Runs `load` when `deps` change; `reload` re-runs it and keeps the last data while loading. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const id = ++sequence.current;
    setLoading(true);
    try {
      const value = await loadRef.current();
      if (id !== sequence.current) return;
      setData(value);
      setError(null);
    } catch (caught) {
      if (id !== sequence.current) return;
      setError(errorText(caught));
    } finally {
      if (id === sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, deps);

  return { data, error, loading, reload };
}

export function useInterval(callback: () => void, ms: number, enabled = true) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') saved.current();
    }, ms);
    return () => window.clearInterval(timer);
  }, [ms, enabled]);
}

export const NOTIFICATIONS_EVENT = 'ccx:notifications-new';

/** Calls `callback` whenever the bell sees new Currencycloud notifications. */
export function useOnNotifications(callback: () => void) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    const listener = () => saved.current();
    window.addEventListener(NOTIFICATIONS_EVENT, listener);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, listener);
  }, []);
}

function subscribeHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export function useHashRoute(): string {
  return useSyncExternalStore(subscribeHash, () => window.location.hash.replace(/^#\/?/, '').split('?')[0] || '');
}

export function navigate(route: string) {
  window.location.hash = `/${route}`;
}

/** Re-renders periodically so relative times ("2 min ago") stay current. */
export function useNow(ms = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), ms);
  return now;
}
