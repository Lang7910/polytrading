import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "./http.ts";

test("immediate effect cleanup skips the request and the next mount still loads", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ price: 42 }));
  const get = createClient(["https://market.test"]);
  const first = new AbortController();
  const pending = get("/ticker", first.signal);
  first.abort();

  const second = new AbortController();
  await assert.rejects(pending, { name: "AbortError" });
  assert.deepEqual(await get("/ticker", second.signal), { price: 42 });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[1]?.signal, second.signal);
});
