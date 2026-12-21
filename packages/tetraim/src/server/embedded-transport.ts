import { BunWebSockets } from "@colyseus/bun-websockets";
import { CloseCode, type Router } from "@colyseus/core";

/** The parts of Bun's ServerWebSocket that Colyseus uses. */
export interface BunSocket {
  readonly readyState: number;
  send(data: string | Uint8Array): unknown;
  sendBinary(data: Uint8Array): unknown;
  cork<T>(callback: () => T): T;
  close(code?: number, reason?: string): void;
}

/** Whether a cross-origin page at `origin` may call matchmaking; the host server's allowlist. */
export type OriginCheck = (origin: string) => boolean;

/**
 * CORS headers for a matchmaking response, or none. Colyseus' defaults are
 * not used: they allow "*", and its getCorsHeaders echoes any Origin with
 * credentials allowed, which would let every website matchmake as a visitor.
 * Only an origin the host explicitly allows gets headers; a same-origin
 * request needs none.
 */
export function corsHeaders(request: Request, allowOrigin: OriginCheck): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin || origin === new URL(request.url).origin || !allowOrigin(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    // The Colyseus SDK sends its requests with credentials.
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "POST",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
  };
}

export interface EmbeddedSocket {
  readonly data: { url: string; searchParams: URLSearchParams; headers: Headers; remoteAddress: string };
  close(code?: number, reason?: string): void;
}

/** WebSocket close code 1009, "Message Too Big" (RFC 6455). */
export const MESSAGE_TOO_BIG = 1009;

/**
 * A Colyseus transport that doesn't open a port of its own. The host HTTP
 * server (Elysia here) forwards matchmaking requests and WebSocket events to
 * it, so Tetraim shares the site's origin and port: no extra port to expose,
 * and no CORS beyond the host's own origin allowlist. It reuses Colyseus' Bun transport for everything after the socket
 * is accepted.
 */
export class EmbeddedTransport extends BunWebSockets {
  private boundRouter: Router | undefined;
  /**
   * The largest message a client may send, in bytes. Bun can't enforce it:
   * the host server sets one payload limit for all of its sockets, and that
   * one is larger. So message() checks every message against it.
   */
  readonly maxPayloadLength: number;

  constructor(options: ConstructorParameters<typeof BunWebSockets>[0] = {}) {
    super(options);
    // BunWebSockets' own default when none is given.
    this.maxPayloadLength = options?.maxPayloadLength ?? 4 * 1024;
  }

  override bindRouter(router: Router) {
    super.bindRouter(router);
    this.boundRouter = router;
  }

  override listen(_port: number, _hostname?: string, _backlog?: number, listeningListener?: () => void) {
    listeningListener?.();
    return this;
  }

  override shutdown() {
    for (const ws of [...this.clients]) ws.close(CloseCode.NORMAL_CLOSURE, "SERVER_STOP");
  }

  /**
   * Answers a matchmaking request; `pathname` is the path below the mount
   * point. CORS headers are added only for origins `allowOrigin` accepts.
   */
  async http(request: Request, pathname: string, allowOrigin: OriginCheck = () => false): Promise<Response> {
    const cors = corsHeaders(request, allowOrigin);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, Vary: "Origin" } });
    const router = this.boundRouter;
    if (!router || router.findRoute(request.method, pathname) === undefined) return new Response("Not Found", { status: 404, headers: { Vary: "Origin" } });
    const url = new URL(request.url);
    url.pathname = pathname;
    const response = await router.handler(new Request(url, request));
    const headers = new Headers(response.headers);
    // Drop any CORS headers Colyseus set itself, then add ours (if any).
    for (const key of [...headers.keys()]) if (key.startsWith("access-control-")) headers.delete(key);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    headers.append("Vary", "Origin");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }

  /** Hands an accepted WebSocket to Colyseus; returns the handle for message() and closed(). */
  open(socket: BunSocket, request: Request, pathname: string, remoteAddress: string): EmbeddedSocket {
    const url = new URL(request.url);
    // Colyseus reads connection details from ws.data and writes through the
    // socket's own methods; forward those to the real Bun socket.
    const handle = {
      data: { url: pathname, searchParams: url.searchParams, headers: request.headers, remoteAddress },
      get readyState() { return socket.readyState; },
      send: (data: string | Uint8Array) => socket.send(data),
      sendBinary: (data: Uint8Array) => socket.sendBinary(data),
      cork: <T>(callback: () => T) => socket.cork(callback),
      close: (code?: number, reason?: string) => socket.close(code, reason),
    };
    void this.onConnection(handle as never);
    return handle;
  }

  /**
   * Passes a client's message to Colyseus. Anything that isn't text or bytes
   * is dropped; one over maxPayloadLength closes the socket instead.
   */
  message(handle: EmbeddedSocket, message: unknown) {
    const bytes = typeof message === "string" ? Buffer.from(message)
      : message instanceof ArrayBuffer ? Buffer.from(message)
      : ArrayBuffer.isView(message) ? Buffer.from(message.buffer, message.byteOffset, message.byteLength)
      : null;
    if (!bytes) return;
    if (bytes.byteLength > this.maxPayloadLength) {
      handle.close(MESSAGE_TOO_BIG, "MESSAGE_TOO_BIG");
      return;
    }
    this.clientWrappers.get(handle as never)?.emit("message", bytes);
  }

  closed(handle: EmbeddedSocket, code: number) {
    const index = this.clients.indexOf(handle as never);
    if (index >= 0) this.clients.splice(index, 1);
    const wrapper = this.clientWrappers.get(handle as never);
    if (!wrapper) return;
    this.clientWrappers.delete(handle as never);
    wrapper.emit("close", code);
  }
}
