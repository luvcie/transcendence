import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "@colyseus/sdk";
import { Button, decodeSnapshot, decodeWelcome, encodeInput, makeInput, Msg, type Snapshot } from "@42tris/tetraim";
import { createEmbeddedTetraim } from "@42tris/tetraim/server";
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
