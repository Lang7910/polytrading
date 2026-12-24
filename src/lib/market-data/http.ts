import type { Ticker } from "@/lib/types";

/** Reads JSON from the first host that answers, and starts with that one next time. */
export function createClient(hosts: string[]) {
  let preferred = 0;
  return async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    if (signal) {
      // Let Strict Mode clean up its first effect before starting any network requests.
      await Promise.resolve();
      signal.throwIfAborted();
    }

    let failure: unknown;
    for (let i = 0; i < hosts.length; i += 1) {
      const host = (preferred + i) % hosts.length;
      try {
        const response = await fetch(`${hosts[host]}${path}`, { cache: "no-store", signal });
        if (!response.ok) throw new Error(`${new URL(hosts[host]).host} responded ${response.status}`);
        preferred = host;
        return (await response.json()) as T;
      } catch (error) {
        if (signal?.aborted) throw error;
        failure = error;
      }
    }
    throw failure;
  };
}

export function toTicker(open: number, price: number): Ticker {
  return { price, changePct: open > 0 ? (price / open - 1) * 100 : 0 };
}

/** "BTCUSDT", "BTC-USDT" and "BTC-USDT-SWAP" all belong to BTC. */
export function baseAsset(symbol: string | undefined) {
  return symbol?.replace(/-?USDT(-SWAP)?$/, "");
}
