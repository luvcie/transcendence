import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "@colyseus/sdk";
import { Button, decodeSnapshot, decodeWelcome, encodeInput, makeInput, Msg, type Snapshot } from "@42tris/tetraim";
import { createEmbeddedTetraim, MESSAGE_TOO_BIG } from "@42tris/tetraim/server";
import { createApp } from "../src/app";

let tetraim: Awaited<ReturnType<typeof createEmbeddedTetraim>>;
let app: ReturnType<typeof createApp>;
let endpoint = "";

beforeAll(async () => {
  tetraim = await createEmbeddedTetraim();
  app = createApp({ tetraim: tetraim.transport, scheduled: false }).listen({ port: 0, hostname: "127.0.0.1" });
  endpoint = `http://127.0.0.1:${app.server!.port}/colyseus`;
});
afterAll(async () => {
  await tetraim.stop();
  await app.stop();
});

test("Tetraim rooms run on the site's own port under /colyseus", async () => {
  const join = async (name: string) => {
    const room = await new Client(endpoint).joinOrCreate("tetraim", { name });
    const got = { id: -1, snapshots: [] as Snapshot[] };
    room.onMessage(Msg.Welcome, (b: Uint8Array) => { got.id = decodeWelcome(b).id; });
    room.onMessage(Msg.Snapshot, (b: Uint8Array) => { got.snapshots.push(decodeSnapshot(b)); });
    for (const t of [Msg.Roster, Msg.Phase, Msg.Shot, Msg.Hit, Msg.Kill]) room.onMessage(t, () => {});
    return { room, got };
  };
  const a = await join("Alice");
  const b = await join("Bob");
  expect(b.room.roomId).toBe(a.room.roomId);
  for (let seq = 1; seq <= 20; seq++) {
    b.room.sendBytes(Msg.Input, encodeInput(makeInput(seq, Button.Forward, 0, 0, 0)));
    await Bun.sleep(1000 / 60);
  }
  await Bun.sleep(150);
  expect([a.got.id, b.got.id].sort()).toEqual([0, 1]);
  expect(b.got.snapshots.at(-1)!.ack).toBe(20);
  expect(a.got.snapshots.at(-1)!.players).toHaveLength(2);
  await a.room.leave();
  await b.room.leave();
});

test("cross-site pages can't open Tetraim sockets", async () => {
  const port = app.server!.port;
  const response = await fetch(`http://127.0.0.1:${port}/colyseus/abc/DEF234`, {
    headers: { upgrade: "websocket", connection: "Upgrade", origin: "https://evil.example", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13" },
  });
  expect(response.status).toBe(403);
});

// Matchmaking CORS: only this site and the allowlisted origins (in development, the Vite dev server).
// "nope" is not a room type, so these requests reach Colyseus but create nothing.
const matchmake = (origin?: string, method = "POST") => fetch(`http://127.0.0.1:${app.server!.port}/colyseus/matchmake/joinOrCreate/nope`, {
  method,
  headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...(method === "OPTIONS" ? { "access-control-request-method": "POST" } : {}) },
  ...(method === "POST" ? { body: "{}" } : {}),
});
const corsOf = (response: Response) => [...response.headers.keys()].filter(key => key.startsWith("access-control-"));

test("matchmaking never answers with a wildcard or a stranger's origin", async () => {
  const stranger = await matchmake("https://evil.example");
  expect(stranger.status).toBe(403);
  expect(corsOf(stranger)).toEqual([]);
  const strangerPreflight = await matchmake("https://evil.example", "OPTIONS");
  expect(strangerPreflight.status).toBe(403);
  expect(corsOf(strangerPreflight)).toEqual([]);

  // No Origin (same-origin navigations, curl) and the site's own origin need no CORS headers at all.
  const plain = await matchmake();
  expect(plain.status).not.toBe(403);
  expect(corsOf(plain)).toEqual([]);
  const own = await matchmake(`http://127.0.0.1:${app.server!.port}`);
  expect(corsOf(own)).toEqual([]);
});

test("matchmaking allows exactly the allowlisted origins", async () => {
  const allowed = await matchmake("http://localhost:5173");
  expect(allowed.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");
  expect(allowed.headers.get("vary")).toContain("Origin");
  const preflight = await matchmake("http://localhost:5173", "OPTIONS");
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  expect(preflight.headers.get("access-control-allow-methods")).toBe("POST");
});

test("a Tetraim message over 1024 bytes closes the socket", async () => {
  // The site's server lets any socket send up to 4096 bytes, so this limit is Tetraim's own check.
  expect(tetraim.transport.maxPayloadLength).toBe(1024);
  const room = await new Client(endpoint).create("tetraim", { name: "Big" });
  for (const t of [Msg.Welcome, Msg.Snapshot, Msg.Roster, Msg.Phase, Msg.Shot, Msg.Hit, Msg.Kill]) room.onMessage(t, () => {});
  let closed: number | undefined;
  room.onLeave(code => { closed = code; });
  // Just under the limit, with the message's type byte: still connected.
  room.sendBytes(Msg.Input, new Uint8Array(1000));
  await Bun.sleep(100);
  expect(closed).toBeUndefined();
  room.sendBytes(Msg.Input, new Uint8Array(1500));
  for (let i = 0; i < 50 && closed === undefined; i++) await Bun.sleep(20);
  expect(closed).toBe(MESSAGE_TOO_BIG);
});
