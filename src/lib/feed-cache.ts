/** Serves the last result at once while a newer one is fetched, and never fetches the same key twice at a time. */
export function createFeedCache<K, V extends { fetchedAt: number }>(
  load: (key: K) => Promise<V>,
  { freshMs, staleMs }: { freshMs: number; staleMs: number | ((value: V) => number) },
) {
  const values = new Map<K, V>();
  const inFlight = new Map<K, Promise<V>>();

  function refresh(key: K): Promise<V> {
    const running = inFlight.get(key);
    if (running) return running;
    const request = load(key)
      .then((value) => {
        values.set(key, value);
        return value;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, request);
    return request;
  }

  return {
    /** `defer` runs a refresh after the response has been sent. */
    get(key: K, defer: (task: () => Promise<unknown>) => void): V | Promise<V> {
      const cached = values.get(key);
      const age = cached ? Date.now() - cached.fetchedAt : Infinity;
      if (!cached || age >= (typeof staleMs === "number" ? staleMs : staleMs(cached))) return refresh(key);
      if (age >= freshMs) defer(() => refresh(key).catch(() => undefined));
      return cached;
    },
  };
}
