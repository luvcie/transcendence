import { BunWebSockets } from "@colyseus/bun-websockets";
import { CloseCode, matchMaker, type Router } from "@colyseus/core";

/** The parts of Bun's ServerWebSocket that Colyseus uses. */
export interface BunSocket {
  readonly readyState: number;
  send(data: string | Uint8Array): unknown;
  sendBinary(data: Uint8Array): unknown;
  cork<T>(callback: () => T): T;
  close(code?: number, reason?: string): void;
}

export interface EmbeddedSocket {
  readonly data: { url: string; searchParams: URLSearchParams; headers: Headers; remoteAddress: string };
}

/**
 * A Colyseus transport that doesn't open a port of its own. The host HTTP
 * server (Elysia here) forwards matchmaking requests and WebSocket events to
 * it, so Tetraim shares the site's origin and port: no extra port to expose,
 * no CORS. It reuses Colyseus' Bun transport for everything after the socket
 * is accepted.
 */
export class EmbeddedTransport extends BunWebSockets {
  private boundRouter: Router | undefined;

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

  /** Answers a matchmaking request; `pathname` is the path below the mount point. */
  async http(request: Request, pathname: string): Promise<Response> {
    const router = this.boundRouter;
    if (!router || router.findRoute(request.method, pathname) === undefined) return new Response("Not Found", { status: 404 });
    const url = new URL(request.url);
    url.pathname = pathname;
    const response = await router.handler(new Request(url, request));
    const headers = new Headers(response.headers);
    const cors = { ...matchMaker.controller.DEFAULT_CORS_HEADERS, ...matchMaker.controller.getCorsHeaders(request.headers) };
    for (const [key, value] of Object.entries(cors)) if (!headers.has(key)) headers.set(key, String(value));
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

  message(handle: EmbeddedSocket, message: unknown) {
    const bytes = typeof message === "string" ? Buffer.from(message)
      : message instanceof ArrayBuffer ? Buffer.from(message)
      : ArrayBuffer.isView(message) ? Buffer.from(message.buffer, message.byteOffset, message.byteLength)
      : null;
    if (!bytes) return;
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
