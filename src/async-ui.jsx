import React, { useCallback, useEffect, useRef, useState } from 'react';

export function useResource(load) {
  const [result, setResult] = useState({ load: null });
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const items = await load();
      if (id === request.current) setResult({ load, items });
    } catch {
      if (id === request.current) setResult(previous => ({ ...(previous.load === load ? previous : {}), load, error: true }));
    }
  }, [load]);

  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      request.current++;
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  return { ...(result.load === load ? result : {}), refresh };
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
