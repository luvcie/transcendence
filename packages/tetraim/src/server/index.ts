import { BunWebSockets } from "@colyseus/bun-websockets";
import { Server } from "@colyseus/core";
import { EmbeddedTransport } from "./embedded-transport";
import { TetraimRoom } from "./room";

export { EmbeddedTransport, MESSAGE_TOO_BIG, corsHeaders, type BunSocket, type EmbeddedSocket, type OriginCheck } from "./embedded-transport";
export { TetraimRoom } from "./room";
export { Match, type MatchPeer, type MatchPlayer } from "./match";

function createServer(transport: BunWebSockets) {
  const server = new Server({ transport, gracefullyShutdown: false, greet: false });
  server.define("tetraim", TetraimRoom);
  return server;
}

/**
 * Tetraim inside the host HTTP server: matchmaking and room sockets are
 * forwarded to the returned transport (see the /colyseus routes in
 * @42tris/server). This is how the site runs it.
 */
export async function createEmbeddedTetraim() {
  const transport = new EmbeddedTransport({ maxPayloadLength: 1024 });
  const server = createServer(transport);
  await server.listen(0);
  return {
    transport,
    async stop() { await server.gracefullyShutdown(false); },
  };
}

/** Tetraim as a standalone Colyseus server on its own port (tests, separate deployments). */
export async function startTetraimServer({ port, hostname = "127.0.0.1" }: { port: number; hostname?: string }) {
  const server = createServer(new BunWebSockets({ maxPayloadLength: 1024, idleTimeout: 30 }));
  await server.listen(port, hostname);
  return {
    port,
    async stop() { await server.gracefullyShutdown(false); },
  };
}
