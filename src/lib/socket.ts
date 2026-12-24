import type { ConnectionStatus } from "@/lib/types";

const MAX_BACKOFF_MS = 30_000;
/** Every stream we use speaks at least this often; longer silence means the connection is dead. */
const SILENCE_MS = 45_000;

interface SocketOptions {
  /** Tried in turn, moving on after each failed connection. */
  urls: string[];
  onOpen?: (send: (data: string) => void) => void;
  onMessage: (data: unknown) => void;
  onStatus?: (status: ConnectionStatus) => void;
  /** Sent every 10 seconds to servers that expect an application-level heartbeat. */
  ping?: string;
}

/** A WebSocket that reconnects until the returned function is called. */
export function openSocket({ urls, onOpen, onMessage, onStatus, ping }: SocketOptions): () => void {
  let socket: WebSocket | null = null;
  let attempt = 0;
  let host = 0;
  let closed = false;
  let retryTimer = 0;
  let lastMessageAt = 0;

  function drop() {
    const current = socket;
    socket = null;
    if (!current) return;
    current.onopen = current.onmessage = current.onclose = null;
    current.close();
  }

  function retry() {
    drop();
    onStatus?.("offline");
    const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt) * (0.7 + Math.random() * 0.6);
    attempt += 1;
    retryTimer = window.setTimeout(connect, delay);
  }

  function connect() {
    if (closed) return;
    let opened = false;
    const current = new WebSocket(urls[host % urls.length]);
    socket = current;
    lastMessageAt = Date.now();
    current.onopen = () => {
      opened = true;
      attempt = 0;
      onStatus?.("live");
      onOpen?.((data) => current.send(data));
    };
    current.onmessage = (event) => {
      lastMessageAt = Date.now();
      let data: unknown;
      try {
        data = JSON.parse(String(event.data));
      } catch {
        return; // "PONG"
      }
      onMessage(data);
    };
    current.onclose = () => {
      if (!opened) host += 1;
      retry();
    };
  }

  const heartbeat = window.setInterval(() => {
    if (!socket) return;
    if (Date.now() - lastMessageAt > SILENCE_MS) retry();
    else if (ping && socket.readyState === WebSocket.OPEN) socket.send(ping);
  }, 10_000);

  onStatus?.("connecting");
  connect();

  return () => {
    closed = true;
    window.clearTimeout(retryTimer);
    window.clearInterval(heartbeat);
    drop();
  };
}
