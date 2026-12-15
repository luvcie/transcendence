import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@colyseus/sdk";
import {
  ArenaPhysics, Button, COUNTDOWN_TICKS, decodeHit, decodePhase, decodeRoster, decodeSnapshot, decodeWelcome, encodeInput,
  EYE_OFFSET, loadRapier, makeInput, MAX_INPUT_TOKENS, MAX_REWIND_TICKS, Msg, VIEW_TICK_SCALE, type Rapier,
} from "../src";
import { Match, startTetraimServer } from "../src/server";

let rapier: Rapier;
beforeAll(async () => { rapier = await loadRapier(); });

function peer() {
  const inbox: { type: number; bytes: Uint8Array }[] = [];
  return { inbox, send: (type: number, bytes: Uint8Array) => { inbox.push({ type, bytes }); }, of: (type: number) => inbox.filter(m => m.type === type) };
}

function playingMatch() {
  const match = new Match(new ArenaPhysics(rapier), "TEST01");
  const a = peer(), b = peer();
  match.join("a", a, "Alice");
  match.join("b", b, "Bob");
  for (let i = 0; i < COUNTDOWN_TICKS; i++) match.step();
  expect(match.phase).toBe("playing");
  return { match, a, b, alice: match.players.get("a")!, bob: match.players.get("b")! };
}

/** Sends idle inputs holding a weapon until it is ready to fire. */
function equip(match: Match, key: string, weapon: number, fromSeq = 1): number {
  let seq = fromSeq;
  for (let i = 0; i < 24; i++) { match.queueInput(key, makeInput(seq++, 0, 0, 0, weapon)); match.step(); }
  return seq;
}

function aim(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) {
  const dx = to.x - from.x, dy = to.y - (from.y + EYE_OFFSET), dz = to.z - from.z;
  return { yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

describe("match", () => {
  test("assigns ids and starts a countdown with two players", () => {
    const match = new Match(new ArenaPhysics(rapier), "TEST01");
    const a = peer(), b = peer();
    match.join("a", a, "Alice");
    expect(decodeWelcome(a.of(Msg.Welcome)[0]!.bytes).id).toBe(0);
    match.join("b", b, "  Bob\u0000 ");
    expect(decodeWelcome(b.of(Msg.Welcome)[0]!.bytes).id).toBe(1);
    expect(decodeRoster(a.of(Msg.Roster).at(-1)!.bytes)).toEqual([{ id: 0, name: "Alice" }, { id: 1, name: "Bob" }]);
    expect(decodePhase(b.of(Msg.Phase).at(-1)!.bytes).phase).toBe("countdown");
  });

  test("lag compensation hits where the shooter saw the target", () => {
    const { match, a, alice, bob } = playingMatch();
    const seq = equip(match, "a", 2);
    Object.assign(alice.state, { x: -20, y: 1, z: -20 });
    // Bob runs sideways 7.5 m/s; record where he was each tick.
    const seen = new Map<number, number>();
    for (let i = 0; i < 12; i++) {
      bob.state.x = -22 + i * 0.125;
      Object.assign(bob.state, { y: 1, z: -10 });
      match.step();
      seen.set(match.tick, bob.state.x);
    }
    // Alice saw Bob 8 ticks ago (≈133 ms): he has moved 1 m since.
    const viewTick = match.tick - 8;
    const target = { x: seen.get(viewTick)!, y: 1, z: -10 };
    const { yaw, pitch } = aim(alice.state, target);
    match.queueInput("a", makeInput(seq, Button.Fire, yaw, pitch, 2, viewTick * VIEW_TICK_SCALE));
    match.step();
    const hit = a.of(Msg.Hit).map(m => decodeHit(m.bytes));
    expect(hit).toEqual([{ target: 1, damage: 70, head: false, killed: false }]);
    expect(bob.hp).toBe(30);
  });

  test("the same shot without lag compensation misses, and rewind is capped", () => {
    const { match, a, alice, bob } = playingMatch();
    Object.assign(alice.state, { x: -20, y: 1, z: -20 });
    const seen = new Map<number, number>();
    for (let i = 0; i < 40; i++) {
      bob.state.x = -24 + i * 0.125;
      Object.assign(bob.state, { y: 1, z: -10 });
      match.step();
      seen.set(match.tick, bob.state.x);
    }
    const old = match.tick - 8;
    const { yaw, pitch } = aim(alice.state, { x: seen.get(old)!, y: 1, z: -10 });
    // Claims to be seeing the present: Bob is 1 m away from the aim point.
    match.queueInput("a", makeInput(1, Button.Fire, yaw, pitch, 0, match.tick * VIEW_TICK_SCALE));
    match.step();
    expect(a.of(Msg.Hit)).toHaveLength(0);
    // Claims a view far older than allowed: clamped to MAX_REWIND_TICKS.
    const ancient = match.tick - MAX_REWIND_TICKS - 10;
    const far = aim(alice.state, { x: seen.get(ancient)!, y: 1, z: -10 });
    match.queueInput("a", makeInput(2, Button.Fire, far.yaw, far.pitch, 0, ancient * VIEW_TICK_SCALE));
    for (let i = 0; i < 10; i++) match.step();
    expect(a.of(Msg.Hit)).toHaveLength(0);
  });

  test("headshots, kills, scores and respawn", () => {
    const { match, a, alice, bob } = playingMatch();
    const seq = equip(match, "a", 2);
    Object.assign(alice.state, { x: -20, y: 1, z: -20 });
    Object.assign(bob.state, { x: -20, y: 1, z: -10 });
    match.step();
    const { yaw, pitch } = aim(alice.state, { x: -20, y: 1 + EYE_OFFSET, z: -10 });
    match.queueInput("a", makeInput(seq, Button.Fire, yaw, pitch, 2, match.tick * VIEW_TICK_SCALE));
    match.step();
    expect(decodeHit(a.of(Msg.Hit)[0]!.bytes)).toEqual({ target: 1, damage: 140, head: true, killed: true });
    expect(bob.alive).toBe(false);
    expect(alice.score).toBe(1);
    for (let i = 0; i < 125; i++) match.step();
    expect(bob.alive).toBe(true);
    expect(bob.hp).toBe(100);
  });

  test("a client can't move faster by flooding inputs", () => {
    const { match, alice } = playingMatch();
    const x0 = alice.state.x;
    for (let seq = 1; seq <= 100; seq++) match.queueInput("a", makeInput(seq, Button.Right, 0, 0, 0));
    for (let i = 0; i < 10; i++) match.step();
    // At most MAX_INPUT_TOKENS banked + 1 per tick are simulated; the rest wait or drop.
    const simulated = MAX_INPUT_TOKENS + 10;
    expect(alice.state.x - x0).toBeLessThan(simulated * 7.5 / 60 + 0.01);
    expect(alice.state.x - x0).toBeGreaterThan(0.5);
  });
});

describe("colyseus server", () => {
  let server: Awaited<ReturnType<typeof startTetraimServer>>;
  const port = 25000 + Math.floor(Math.random() * 1000);
  beforeAll(async () => { server = await startTetraimServer({ port }); });
  afterAll(async () => { await server.stop(); });

  test("two clients matchmake, exchange msgpack inputs and snapshots", async () => {
    const endpoint = `http://127.0.0.1:${port}`;
    const join = async (name: string) => {
      const room = await new Client(endpoint).joinOrCreate("tetraim", { name });
      const got = { welcome: -1, snapshots: [] as ReturnType<typeof decodeSnapshot>[], phases: [] as string[] };
      room.onMessage(Msg.Welcome, (b: Uint8Array) => { got.welcome = decodeWelcome(b).id; });
      room.onMessage(Msg.Snapshot, (b: Uint8Array) => { got.snapshots.push(decodeSnapshot(b)); });
      room.onMessage(Msg.Phase, (b: Uint8Array) => { got.phases.push(decodePhase(b).phase); });
      for (const t of [Msg.Roster, Msg.Shot, Msg.Hit, Msg.Kill]) room.onMessage(t, () => {});
      return { room, got };
    };
    const a = await join("Alice");
    const b = await join("Bob");
    expect(b.room.roomId).toBe(a.room.roomId);
    expect(a.room.roomId).toMatch(/^[A-Z2-9]{6}$/);
    for (let seq = 1; seq <= 30; seq++) {
      a.room.sendBytes(Msg.Input, encodeInput(makeInput(seq, Button.Forward, 0, 0, 0)));
      await Bun.sleep(1000 / 60);
    }
    await Bun.sleep(200);
    expect(a.got.welcome).toBe(0);
    expect(b.got.welcome).toBe(1);
    expect(b.got.phases).toContain("countdown");
    const last = a.got.snapshots.at(-1)!;
    expect(last.ack).toBe(30);
    expect(last.players).toHaveLength(2);
    const me = last.players.find(p => p.id === 0)!;
    expect(me.z).toBeGreaterThan(-20 + 1); // walked forward
    // Snapshots at ~30 Hz.
    expect(a.got.snapshots.length).toBeGreaterThan(12);
    await a.room.leave();
    await Bun.sleep(100);
    expect(b.got.phases.at(-1)).toBe("waiting");
    await b.room.leave();
  });
});
