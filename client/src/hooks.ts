import { useCallback, useEffect, useRef, useState } from 'react';
import { asMessage } from './api';

/**
 * Load data for the given inputs, and again on `reload`.
 *
 * Changing the inputs clears what is shown; reloading keeps it until the new
 * data is there. A late answer to an earlier question is dropped.
 */
export function useLoad<T>(load: () => Promise<T>, inputs: readonly unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const run = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const result = await load();
      if (run === latest.current) setData(result);
    } catch (e) {
      if (run === latest.current) setError(asMessage(e));
    } finally {
      if (run === latest.current) setLoading(false);
    }
  }, inputs);

  useEffect(() => {
    setData(undefined);
    void reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);

  return { data, error, loading, reload };
}

/** A value once it has stopped changing for a moment, such as text being typed. */
export function useSettled<T>(value: T, delayMs = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/** Run something that changes data: one at a time, with its outcome as a message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const running = useRef(false);

  async function run(work: () => Promise<string>): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      setSuccess(await work());
      return true;
    } catch (e) {
      setError(asMessage(e));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { busy, error, success, run, setError, setSuccess };
}
