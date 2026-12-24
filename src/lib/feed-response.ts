import { gzipSync } from "node:zlib";

/** Next.js compresses pages but not route handlers. Each feed is compressed once and shared by all clients. */
const bodies = new WeakMap<object, Uint8Array<ArrayBuffer>>();

export function feedResponse(request: Request, feed: object): Response {
  if (!/\bgzip\b/.test(request.headers.get("accept-encoding") ?? "")) return Response.json(feed);
  let body = bodies.get(feed);
  if (!body) {
    body = new Uint8Array(gzipSync(JSON.stringify(feed)));
    bodies.set(feed, body);
  }
  return new Response(body, {
    headers: { "Content-Type": "application/json", "Content-Encoding": "gzip", Vary: "Accept-Encoding" },
  });
}
