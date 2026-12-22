import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@colyseus/sdk";
import {
  ArenaPhysics, Button, COUNTDOWN_TICKS, CRUSHED, DROP_EVERY_TICKS, DROP_MAX_TOP, SCATTER_PIECES, DROP_FIRST_TICKS, DROP_START_Y, DROP_STEP_TICKS,
  dropCubes, dropLandTick, dropY, decodeDrops, SPAWNS, RESPAWN_TICKS, decodeHit, decodeKill, decodePhase, decodeRoster, decodeSnapshot, decodeWelcome, encodeInput,
  decodeTetris, decodeUpgrade, EndReason, equip, EYE_OFFSET, Gun, loadRapier, makeInput, MAX_HP, MAX_INPUT_TOKENS,
  MAX_REWIND_TICKS, Msg, TERRAIN_CUBE, TetrisKey, TetrisRunner, VIEW_TICK_SCALE, WEAPONS, type Rapier,
} from "../src";
import { Match, startTetraimServer, type MatchPlayer } from "../src/server";
import { DEFAULT_HANDLING, Piece } from "@42tris/core";
import { brimmingBoard, riggedBoard } from "./boards";

let rapier: Rapier;
beforeAll(async () => { rapier = await loadRapier(); });

function peer() {
  const inbox: { type: number; bytes: Uint8Array }[] = [];
  return { inbox, send: (type: number, bytes: Uint8Array) => { inbox.push({ type, bytes }); }, of: (type: number) => inbox.filter(m => m.type === type) };
}

/** A match past its countdown; by default with no scattered pieces, so lanes stay clear. */
function playingMatch(seed = 1, scatter = 0) {
  let r = seed;
  const random = () => ((r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const physics = new ArenaPhysics(rapier);
  const match = new Match(physics, "TEST01", random, scatter);
  const a = peer(), b = peer();
  match.join("a", a, "Alice");
  match.join("b", b, "Bob");
  for (let i = 0; i < COUNTDOWN_TICKS; i++) match.step();
  expect(match.phase).toBe("playing");
  return { match, a, b, physics, alice: match.players.get("a")!, bob: match.players.get("b")! };
}

/** The next input sequence the match accepts from a player (idle inputs advance it). */
const next = (p: MatchPlayer) => p.lastQueued + 1;

/** Hands a player a gun, ready to fire. */
function arm(p: MatchPlayer, gun: number) {
  equip(p.state, gun);
  p.state.cooldown = 0;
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

  test("everyone starts with a loaded J-Gun and a board when the match starts", () => {
    const { a, alice } = playingMatch();
    expect(alice.state.weapon).toBe(Gun.J);
    expect(alice.state.ammo).toBe(WEAPONS[Gun.J]!.magazine);
    expect(alice.hp).toBe(MAX_HP);
    const sync = decodeTetris(a.of(Msg.Tetris).at(-1)!.bytes);
    expect(sync.seq).toBe(alice.tetris!.seq);
    expect(TetrisRunner.fromSync(sync).game.saveState()).toEqual(alice.tetris!.game.saveState());
  });

  test("lag compensation hits where the shooter saw the target", () => {
    const { match, a, alice, bob } = playingMatch();
    arm(alice, Gun.Square);
    Object.assign(alice.state, { x: -17, y: 1, z: -17 });
    // Bob runs sideways 7.5 m/s; record where he was each tick.
    const seen = new Map<number, number>();
    for (let i = 0; i < 12; i++) {
      bob.state.x = -18.5 + i * 0.125;
      Object.assign(bob.state, { y: 1, z: -11 });
      match.step();
      seen.set(match.tick, bob.state.x);
    }
    // Alice saw Bob 8 ticks ago (≈133 ms): he has moved 1 m since.
    const viewTick = match.tick - 8;
    const target = { x: seen.get(viewTick)!, y: 1, z: -11 };
    const { yaw, pitch } = aim(alice.state, target);
    match.queueInput("a", makeInput(next(alice), Button.Fire, yaw, pitch, 0, viewTick * VIEW_TICK_SCALE));
    match.step();
    const hit = a.of(Msg.Hit).map(m => decodeHit(m.bytes));
    expect(hit).toEqual([{ target: 1, damage: 5, head: false, killed: false }]);
    expect(bob.hp).toBe(5);
  });

  test("the same shot without lag compensation misses, and rewind is capped", () => {
    const { match, a, alice, bob } = playingMatch();
    Object.assign(alice.state, { x: -17, y: 1, z: -17 });
    const seen = new Map<number, number>();
    for (let i = 0; i < 40; i++) {
      bob.state.x = -19.5 + i * 0.125;
      Object.assign(bob.state, { y: 1, z: -11 });
      match.step();
      seen.set(match.tick, bob.state.x);
    }
    const old = match.tick - 8;
    const { yaw, pitch } = aim(alice.state, { x: seen.get(old)!, y: 1, z: -11 });
    // Claims to be seeing the present: Bob is 1 m away from the aim point.
    match.queueInput("a", makeInput(next(alice), Button.Fire, yaw, pitch, 0, match.tick * VIEW_TICK_SCALE));
    match.step();
    expect(a.of(Msg.Hit)).toHaveLength(0);
    // Claims a view far older than allowed: clamped to MAX_REWIND_TICKS.
    const ancient = match.tick - MAX_REWIND_TICKS - 10;
    const far = aim(alice.state, { x: seen.get(ancient)!, y: 1, z: -11 });
    alice.state.cooldown = 0;
    match.queueInput("a", makeInput(next(alice), Button.Fire, far.yaw, far.pitch, 0, ancient * VIEW_TICK_SCALE));
    for (let i = 0; i < 10; i++) match.step();
    expect(a.of(Msg.Hit)).toHaveLength(0);
  });

  test("head and body damage per gun", () => {
    const expected: [number, number, number][] = [
      [Gun.J, 1, 3], [Gun.T, 3, 9], [Gun.JJ, 1, 2], [Gun.S, 3, 5], [Gun.Square, 5, 10], [Gun.I, MAX_HP, MAX_HP],
    ];
    for (const [gun, body, head] of expected) {
      for (const [y, damage] of [[1, body], [1 + EYE_OFFSET, head]] as const) {
        const { match, a, alice, bob } = playingMatch();
        arm(alice, gun);
        Object.assign(alice.state, { x: -17, y: 1, z: -17 });
        Object.assign(bob.state, { x: -17, y: 1, z: -14 });
        match.step();
        const view = aim(alice.state, { x: -17, y, z: -14 });
        match.queueInput("a", makeInput(next(alice), Button.Fire, view.yaw, view.pitch, 0, match.tick * VIEW_TICK_SCALE));
        match.step();
        const hit = decodeHit(a.of(Msg.Hit)[0]!.bytes);
        expect([WEAPONS[gun]!.name, hit.damage]).toEqual([WEAPONS[gun]!.name, Math.min(damage, MAX_HP)]);
        expect(hit.head).toBe(y > 1);
      }
    }
  });

  test("kills score, and the dead respawn with a J-Gun", () => {
    const { match, a, alice, bob } = playingMatch();
    arm(alice, Gun.Square);
    arm(bob, Gun.I);
    Object.assign(alice.state, { x: -17, y: 1, z: -17 });
    Object.assign(bob.state, { x: -17, y: 1, z: -11 });
    match.step();
    const { yaw, pitch } = aim(alice.state, { x: -17, y: 1 + EYE_OFFSET, z: -11 });
    match.queueInput("a", makeInput(next(alice), Button.Fire, yaw, pitch, 0, match.tick * VIEW_TICK_SCALE));
    match.step();
    expect(decodeHit(a.of(Msg.Hit)[0]!.bytes)).toEqual({ target: 1, damage: 10, head: true, killed: true });
    expect(bob.alive).toBe(false);
    expect(alice.score).toBe(1);
    for (let i = 0; i < RESPAWN_TICKS - 5; i++) match.step();
    expect(bob.alive).toBe(false);
    for (let i = 0; i < 10; i++) match.step();
    expect(bob.alive).toBe(true);
    expect(bob.hp).toBe(MAX_HP);
    expect(bob.state.weapon).toBe(Gun.J);
    expect(bob.state.ammo).toBe(WEAPONS[Gun.J]!.magazine);
    expect(alice.state.weapon).toBe(Gun.Square);
  });

  test("a match starts with pieces lying around, low and clear of the spawns", () => {
    const { match, a, physics, alice } = playingMatch(3, SCATTER_PIECES);
    expect(match.drops.length).toBeGreaterThan(SCATTER_PIECES * 0.8);
    // Already landed when the countdown ended, and every client was told.
    const sent = a.of(Msg.Drops).map(m => decodeDrops(m.bytes)).flatMap(m => (m && !m.reset ? m.drops : []));
    expect(sent).toEqual(match.drops);
    const cubes = new Set<string>();
    for (const d of match.drops) {
      expect(dropY(d, match.tick)).toBe(d.landY);
      for (const [x, y, z] of dropCubes(d, d.landY)) {
        expect(cubes.has(`${x},${y},${z}`)).toBe(false);
        cubes.add(`${x},${y},${z}`);
        expect(y + TERRAIN_CUBE).toBeLessThanOrEqual(4);
        for (const s of SPAWNS) expect(Math.hypot(Math.max(x - s.x, 0, s.x - x - TERRAIN_CUBE), Math.max(z - s.z, 0, s.z - z - TERRAIN_CUBE))).toBeGreaterThanOrEqual(3);
      }
    }
    // They're solid: standing on a cube's top holds a player up.
    const [x, y, z] = dropCubes(match.drops[0]!, match.drops[0]!.landY)[0]!;
    expect(physics.standTop(x + 1, z + 1)).toBeGreaterThanOrEqual(y + TERRAIN_CUBE);
    expect(alice.alive).toBe(true);
  });

  test("pieces drop from the sky a row at a time and stay where they land", () => {
    const { match, a, physics } = playingMatch();
    for (let i = 0; i < DROP_FIRST_TICKS; i++) match.step();
    expect(match.drops.length).toBe(1);
    const d = match.drops[0]!;
    expect(decodeDrops(a.of(Msg.Drops).at(-1)!.bytes)).toEqual({ reset: false, drops: [d] });
    // Whole rows only: the height changes every DROP_STEP_TICKS, by exactly one cube.
    const heights: number[] = [];
    while (match.tick <= dropLandTick(d)) {
      heights.push(dropY(d, match.tick));
      match.step();
    }
    expect(heights[0]).toBe(DROP_START_Y);
    expect(heights.at(-1)).toBe(d.landY);
    for (let i = 1; i < heights.length; i++) expect(heights[i - 1]! - heights[i]!).toBe(i % DROP_STEP_TICKS === 0 ? TERRAIN_CUBE : 0);
    // Landed, it's solid: something to stand on.
    const [cx, cy, cz] = dropCubes(d, d.landY).reduce((p, c) => (c[1] > p[1] ? c : p));
    expect(physics.standTop(cx + 1, cz + 1)).toBe(cy + TERRAIN_CUBE);
    // A new one came every DROP_EVERY_TICKS meanwhile: several are in the air at once.
    expect(match.drops[1]!.startTick).toBe(d.startTick + DROP_EVERY_TICKS);
    expect(match.drops.length).toBe(1 + Math.floor((match.tick - d.startTick) / DROP_EVERY_TICKS));
  });

  test("falling and landed pieces never overlap, and the pile stays under the cap", () => {
    const { match } = playingMatch(7);
    for (let t = 0; t < 4 * 60 * 60; t++) {
      for (const p of match.players.values()) p.tetris = null; // no top-outs ending the match
      match.step();
      if (t % 4) continue;
      const cubes = new Set<string>();
      for (const d of match.drops) {
        const y = dropY(d, match.tick);
        for (const [cx, cy, cz] of dropCubes(d, y)) {
          const key = `${cx},${cy},${cz}`;
          if (cubes.has(key)) throw new Error(`two drops share ${key} at tick ${match.tick}`);
          cubes.add(key);
          if (y === d.landY) expect(cy + TERRAIN_CUBE).toBeLessThanOrEqual(DROP_MAX_TOP);
        }
      }
    }
    expect(match.drops.length).toBeGreaterThan(100);
  });

  test("a drop landing on a player crushes them: a death and a point for the opponent", () => {
    const { match, a, alice, bob } = playingMatch();
    for (let i = 0; i < DROP_FIRST_TICKS; i++) match.step();
    const d = match.drops[0]!;
    // Stand Alice under the lowest cube of the falling piece, on whatever it will land on.
    const [cx, cy, cz] = dropCubes(d, d.landY).reduce((p, c) => (c[1] < p[1] ? c : p));
    for (let i = 0; i < DROP_STEP_TICKS * 4; i++) {
      Object.assign(alice.state, { x: cx + 1, y: cy + 1, z: cz + 1, vx: 0, vy: 0, vz: 0, grounded: true });
      match.step();
    }
    while (alice.alive && match.tick <= dropLandTick(d)) {
      Object.assign(alice.state, { x: cx + 1, y: cy + 1, z: cz + 1, vx: 0, vy: 0, vz: 0, grounded: true });
      match.step();
    }
    expect(alice.alive).toBe(false);
    expect(decodeKill(a.of(Msg.Kill)[0]!.bytes)).toMatchObject({ killer: alice.id, victim: alice.id, weapon: CRUSHED });
    expect([alice.score, bob.score]).toEqual([0, 1]);
  });

  test("respawns stand on top of whatever has piled up on the spawn point", () => {
    const { match, alice, physics } = playingMatch();
    // A 1 m cube on every spawn point.
    for (const [i, s] of SPAWNS.entries()) physics.setDrop(1000 + i, [[Math.floor(s.x), 0, Math.floor(s.z)]], 1);
    alice.state.y = -100;
    match.step();
    expect(alice.alive).toBe(false);
    for (let i = 0; i <= RESPAWN_TICKS; i++) match.step();
    expect(alice.alive).toBe(true);
    // Feet on the 1 m cube (centre 1 m above the feet), not inside it or on the floor.
    expect(alice.state.y).toBeGreaterThanOrEqual(2);
    expect(alice.state.y).toBeLessThan(2.03);
  });

  test("a player who joins or reconnects gets every drop so far", () => {
    const { match, a, alice } = playingMatch();
    for (let i = 0; i < DROP_FIRST_TICKS + DROP_EVERY_TICKS; i++) match.step();
    match.greet(alice);
    expect(decodeDrops(a.of(Msg.Drops).at(-1)!.bytes)).toEqual({ reset: true, drops: match.drops });
    expect(match.drops.length).toBe(2);
  });

  test("dying loses the upgraded gun", () => {
    const { match, alice } = playingMatch();
    arm(alice, Gun.S);
    alice.state.y = -100;
    match.step();
    expect(alice.alive).toBe(false);
    for (let i = 0; i <= RESPAWN_TICKS; i++) match.step();
    expect(alice.alive).toBe(true);
    expect(alice.state.weapon).toBe(Gun.J);
  });

  test("clearing a line hands over that piece's gun", () => {
    const { match, a, b, alice } = playingMatch();
    alice.tetris = riggedBoard(Piece.I, 0, alice.lastQueued);
    match.queueInput("a", makeInput(next(alice), 0, 0, 0, TetrisKey.Drop));
    match.step();
    expect(alice.tetris.lines).toBe(1);
    expect(alice.state.weapon).toBe(Gun.I);
    expect(alice.state.ammo).toBe(1);
    expect(decodeUpgrade(b.of(Msg.Upgrade)[0]!.bytes)).toEqual({ player: 0, weapon: Gun.I, piece: Piece.I });
    // The lock resyncs Alice's prediction.
    expect(decodeTetris(a.of(Msg.Tetris).at(-1)!.bytes).lines).toBe(1);
  });

  test("topping out loses the match at once", () => {
    const { match, a, alice } = playingMatch();
    alice.tetris = brimmingBoard(alice.lastQueued);
    for (let i = 0; i < 10 && match.phase === "playing"; i++) {
      match.queueInput("a", makeInput(next(alice), 0, 0, 0, TetrisKey.Drop));
      match.step();
    }
    expect(match.phase).toBe("ended");
    expect(decodePhase(a.of(Msg.Phase).at(-1)!.bytes)).toEqual({ phase: "ended", endTick: 0, winner: 1, reason: EndReason.TopOut });
  });

  test("a silent player's board keeps falling", () => {
    const { match, alice } = playingMatch();
    const y = alice.tetris!.game.y, seq = alice.tetris!.seq;
    for (let i = 0; i < 4 * 60; i++) match.step();
    expect(alice.tetris!.seq - seq).toBeGreaterThan(3 * 60);
    expect(alice.tetris!.game.y).toBeGreaterThan(y + 2);
    // Inputs for ticks the server already filled in are stale.
    match.queueInput("a", makeInput(seq + 1, Button.Right, 0, 0));
    expect(alice.queue).toHaveLength(0);
  });

  test("a client can't move faster by flooding inputs", () => {
    const { match, alice } = playingMatch();
    const x0 = alice.state.x;
    const first = next(alice);
    for (let seq = first; seq < first + 100; seq++) match.queueInput("a", makeInput(seq, Button.Right, 0, 0));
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
    expect(me.z).toBeGreaterThan(SPAWNS[0]!.z + 1); // walked forward
    // Snapshots at ~30 Hz.
    expect(a.got.snapshots.length).toBeGreaterThan(12);
    await a.room.leave();
    await Bun.sleep(100);
    expect(b.got.phases.at(-1)).toBe("waiting");
    await b.room.leave();
  });
});

describe("tetris handling", () => {
  test("each player's board uses the handling they joined with, and the sync carries it", () => {
    const physics = new ArenaPhysics(rapier);
    const match = new Match(physics, "TEST01", () => 0.5, 0);
    const a = peer(), b = peer();
    const fast = { das: 0, arr: 0, sddas: 0, sdarr: 0 };
    match.join("a", a, "Alice", fast);
    // Out of range and junk values fall back to the defaults.
    match.join("b", b, "Bob", { das: 99, arr: "x" });
    for (let i = 0; i < COUNTDOWN_TICKS; i++) match.step();
    const alice = match.players.get("a")!, bob = match.players.get("b")!;
    expect(alice.tetris!.game.saveState().config.handling).toEqual(fast);
    expect(bob.tetris!.game.saveState().config.handling).toEqual(DEFAULT_HANDLING);
    expect(decodeTetris(a.of(Msg.Tetris).at(-1)!.bytes).state.config.handling).toEqual(fast);

    // With DAS and ARR at 0, one held tick slides Alice's piece to the wall; Bob's moves one column.
    const startX = alice.tetris!.game.x;
    for (const [key, p] of [["a", alice], ["b", bob]] as const) {
      match.queueInput(key, makeInput(next(p), 0, p.yaw, 0, TetrisKey.Left));
    }
    match.step();
    expect(alice.tetris!.game.x).toBeLessThan(startX - 1);
    expect(bob.tetris!.game.x).toBe(startX - 1);
  });
});
