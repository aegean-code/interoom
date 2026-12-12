import React, { useCallback, useEffect, useRef, useState } from 'react';

export function useResource(load) {
  const [result, setResult] = useState({ load: null });
  const request = useRef(null);
  const activeLoad = useRef(null);
  const refresh = useCallback(async () => {
    if (activeLoad.current !== load) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const items = await load(controller.signal);
      if (!controller.signal.aborted) setResult({ load, items });
    } catch {
      if (!controller.signal.aborted) setResult(previous => ({ ...(previous.load === load ? previous : {}), load, error: true }));
    }
  }, [load]);

  useEffect(() => {
    activeLoad.current = load;
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      activeLoad.current = null;
      request.current?.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [load, refresh]);

  const update = useCallback(transform => {
    if (activeLoad.current !== load) return;
    request.current?.abort();
    setResult(previous => previous.load === load && previous.items
      ? { load, items: transform(previous.items) } : previous);
  }, [load]);
  return { ...(result.load === load ? result : {}), refresh, update };
}

export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);

  async function run(action, message = 'Something went wrong. Please try again.') {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(typeof message === 'function' ? message(cause) : message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return { pending, error, run, clearError: () => setError('') };
}

export function Status({ resource, loading = 'Loading…' }) {
  if (resource.error) {
    return <p className="state" role="status">Couldn’t load this. <button className="text-button" onClick={resource.refresh}>Try again</button></p>;
  }
  return resource.items ? null : <p className="state" role="status">{loading}</p>;
}

// A confirmation is a short-lived result of a local action. Restored feed
// data and background refreshes never set one.
export function useConfirmation(duration = 2600) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), duration);
    return () => clearTimeout(timer);
  }, [result, duration]);
  const confirm = useCallback((message, id) => setResult({ message, id }), []);
  return [result, confirm];
}
