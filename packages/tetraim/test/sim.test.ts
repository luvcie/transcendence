import { beforeAll, describe, expect, test } from "bun:test";
import {
  ArenaPhysics, Button, decodeInput, decodeShot, decodeSnapshot, encodeInput, encodeShot, encodeSnapshot,
  eyeOf, loadRapier, makeInput, MOVE_SPEED, SPRINT_FACTOR, WALL_JUMP_SPEED, WALL_KICK_SPEED, quantYaw, shotDirections, SPAWNS, spawnState, stepPlayer, tracePellet,
  WEAPONS, Gun, TetrisKey, ARENA, ARENA_HALF, decodeDrops, encodeDrops, PLAYER_HALF_HEIGHT, PLAYER_HALF_WIDTH, type InputCmd, type PlayerState, type Rapier,
} from "../src";
import { Interpolator, Predictor, ServerClock } from "../src/client";

let rapier: Rapier;
beforeAll(async () => { rapier = await loadRapier(); });

function run(physics: ArenaPhysics, inputs: InputCmd[]): PlayerState {
  const s = spawnState(SPAWNS[0]!);
  for (const cmd of inputs) stepPlayer(physics, s, cmd, true);
  return s;
}

function script(n: number): InputCmd[] {
  const out: InputCmd[] = [];
  for (let i = 1; i <= n; i++) {
    const buttons = (i % 90 < 60 ? Button.Forward : Button.Left) | (i % 47 === 0 ? Button.Jump : 0) | (i % 13 === 0 ? Button.Right : 0);
    out.push(makeInput(i, buttons, Math.PI / 4 + Math.sin(i / 40), 0, 0));
  }
  return out;
}

/** How deep the player is inside the arena cube they overlap most, or ≤ 0. */
function depthInside(s: PlayerState): number {
  let deepest = -Infinity;
  for (const b of ARENA) {
    deepest = Math.max(deepest, Math.min(
      PLAYER_HALF_WIDTH + b.hx - Math.abs(s.x - b.x),
      PLAYER_HALF_HEIGHT + b.hy - Math.abs(s.y - b.y),
      PLAYER_HALF_WIDTH + b.hz - Math.abs(s.z - b.z),
    ));
  }
  return deepest;
}

describe("movement", () => {
  test("lands on the floor and stays grounded", () => {
    const physics = new ArenaPhysics(rapier);
    const s = run(physics, Array.from({ length: 30 }, (_, i) => makeInput(i + 1, 0, 0, 0, 0)));
    expect(s.grounded).toBe(true);
    expect(s.y).toBeGreaterThan(0.99);
    expect(s.y).toBeLessThan(1.05);
  });

  test("reaches move speed and is blocked by the arena wall", () => {
    const physics = new ArenaPhysics(rapier);
    const s = spawnState(SPAWNS[0]!);
    // Face -x and run into the wall at x = -ARENA_HALF.
    for (let i = 1; i <= 240; i++) stepPlayer(physics, s, makeInput(i, Button.Forward, -Math.PI / 2, 0, 0), true);
    expect(s.x).toBeGreaterThan(-ARENA_HALF);
    expect(s.x).toBeLessThan(-ARENA_HALF + 0.4);
    expect(Math.abs(s.vx)).toBeLessThan(0.5);
    // Run along the wall instead: full speed.
    for (let i = 241; i <= 300; i++) stepPlayer(physics, s, makeInput(i, Button.Forward, 0, 0, 0), true);
    expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(MOVE_SPEED, 1);
  });

  test("Shift runs twice as fast", () => {
    const physics = new ArenaPhysics(rapier);
    const walk = spawnState({ x: -15, y: 1.02, z: 15, yaw: 0 });
    const run = spawnState({ x: -15, y: 1.02, z: 15, yaw: 0 });
    // Run along +x, through open floor near the wall.
    for (let i = 1; i <= 20; i++) {
      stepPlayer(physics, walk, makeInput(i, Button.Forward, quantYaw(Math.PI / 2), 0, 0), true);
      stepPlayer(physics, run, makeInput(i, Button.Forward | Button.Sprint, quantYaw(Math.PI / 2), 0, 0), true);
    }
    expect(Math.hypot(walk.vx, walk.vz)).toBeCloseTo(MOVE_SPEED, 1);
    expect(Math.hypot(run.vx, run.vz)).toBeCloseTo(MOVE_SPEED * SPRINT_FACTOR, 1);
  });

  test("jumping again in the air beside a wall kicks off it, once per side", () => {
    const physics = new ArenaPhysics(rapier);
    // In the air beside the west arena wall (x = -20), drifting into it.
    const s = spawnState({ x: -19.7, y: 3, z: -0.5, yaw: 0 });
    Object.assign(s, { vx: -3, vy: 2 });
    let seq = 0;
    const tick = (buttons: number) => stepPlayer(physics, s, makeInput(++seq, buttons, quantYaw(-Math.PI / 2), 0, 0), true);
    expect(physics.wallSide(s.x, s.y, s.z)).toBe(1);
    tick(Button.Jump);
    expect(s.vy).toBeCloseTo(WALL_JUMP_SPEED, 1);
    expect(s.vx).toBeCloseTo(WALL_KICK_SPEED, 1);
    // Holding jump doesn't repeat it; nor does a fresh press off the same wall.
    tick(Button.Jump);
    tick(0);
    Object.assign(s, { x: -19.7, vx: -3 });
    const vy = s.vy;
    tick(Button.Jump);
    expect(s.vy).toBeLessThan(vy);
    expect(s.vx).toBeLessThan(0);
    // Out in the open, a press in the air does nothing.
    const t = spawnState({ x: -15, y: 3, z: 15, yaw: 0 });
    stepPlayer(physics, t, makeInput(1, Button.Jump, 0, 0, 0), true);
    expect(t.vy).toBeLessThan(0);
  });

  test("one jump gets onto the centre, and a second onto its top", () => {
    const physics = new ArenaPhysics(rapier);
    const s = spawnState({ x: 10, y: 1.02, z: 1, yaw: 0 });
    const west = -Math.PI / 2;
    let seq = 0;
    const run = (ticks: number, buttons: number) => {
      for (let i = 0; i < ticks; i++) stepPlayer(physics, s, makeInput(++seq, buttons, west, 0, 0), true);
    };
    // Walking alone stops at the 2 m ring of T's (x = 4).
    run(90, Button.Forward);
    expect(s.y).toBe(1);
    expect(s.x).toBeCloseTo(4.25, 2);
    // One jump lands on the ring, 2 m up…
    run(1, Button.Forward | Button.Jump);
    run(60, Button.Forward);
    expect(s.y).toBe(3);
    expect(s.x).toBeGreaterThan(2);
    // …and another on the O at the very top, 4 m up.
    run(1, Button.Forward | Button.Jump);
    run(25, Button.Forward);
    run(40, 0);
    expect(s.y).toBe(5);
  });

  test("never walks into the side of a higher step", () => {
    // Players run at the cover from random sides and angles, strafing and
    // jumping onto it. Approaching a step from the side used to leave the
    // player inside the next step up, then let them walk through it.
    const physics = new ArenaPhysics(rapier);
    let seed = 7;
    const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
    // Centre and radius of the centre, the two-level steps and an L.
    const stairs = [[0, 0, 5.7], [7, -12, 3.7], [-7, 12, 3.7], [-11, -8, 3.7]] as const;
    for (let run = 0; run < 160; run++) {
      const [cx, cz, radius] = stairs[run % stairs.length]!;
      let s: PlayerState;
      do {
        const angle = rand() * Math.PI * 2, dist = radius + 0.5 + rand() * 3;
        s = spawnState({ x: cx + Math.cos(angle) * dist, y: 1.02, z: cz + Math.sin(angle) * dist, yaw: 0 });
      } while (depthInside(s) > 0 || Math.abs(s.x) > 19.5 || Math.abs(s.z) > 19.5);
      const yaw = Math.atan2(cx - s.x, cz - s.z) + (rand() - 0.5) * 1.6;
      const strafe = rand() < 0.5 ? Button.Left : Button.Right;
      for (let i = 1; i <= 75; i++) {
        const buttons = Button.Forward | (i % 20 < 8 ? strafe : 0) | (rand() < 0.03 ? Button.Jump : 0);
        stepPlayer(physics, s, makeInput(i, buttons, yaw, 0, 0), true);
        const depth = depthInside(s);
        if (depth > 0.025) throw new Error(`run ${run} tick ${i}: ${depth.toFixed(3)} m inside a cube`);
      }
    }
  });

  test("is deterministic across independent worlds", () => {
    const inputs = script(600);
    const a = run(new ArenaPhysics(rapier), inputs);
    const b = run(new ArenaPhysics(rapier), inputs);
    expect(b).toEqual(a);
  });
});

describe("protocol", () => {
  test("input round trip and validation", () => {
    const cmd = makeInput(42, Button.Fire | Button.Left | Button.Reload, 1.234, -0.5, TetrisKey.Left | TetrisKey.Drop, 123456);
    expect(decodeInput(encodeInput(cmd))).toEqual(cmd);
    expect(decodeInput(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(decodeInput(encodeInput({ ...cmd, buttons: 999 }))).toBeNull();
    expect(decodeInput(encodeInput({ ...cmd, tetris: 255 }))?.tetris).toBe(255);
    expect(decodeInput(encodeInput({ ...cmd, tetris: 256 }))).toBeNull();
  });

  test("drops round trip, and bad ones are rejected", () => {
    const drop = { id: 7, type: 2, x: -20, z: 17, startTick: 9001, landY: 3, cells: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 1, 0]] as const };
    expect(decodeDrops(encodeDrops({ reset: true, drops: [drop, { ...drop, id: 8 }] }))).toEqual({ reset: true, drops: [drop, { ...drop, id: 8 }] });
    expect(decodeDrops(encodeDrops({ reset: false, drops: [] }))).toEqual({ reset: false, drops: [] });
    expect(decodeDrops(encodeDrops({ reset: false, drops: [{ ...drop, type: 9 }] }))).toBeNull();
    expect(decodeDrops(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  test("snapshot round trip is exact for simulated values", () => {
    const physics = new ArenaPhysics(rapier);
    const state = run(physics, script(200));
    const snap = { tick: 9001, ack: 200, phase: "playing" as const, phaseEnd: 0, players: [{
      ...state, id: 1, yaw: quantYaw(2), pitch: -300, alive: true, hp: 7, score: 4, protectedTicks: 0,
    }] };
    const bytes = encodeSnapshot(snap);
    expect(bytes.length).toBeLessThan(60);
    expect(decodeSnapshot(bytes)).toEqual(snap);
  });

  test("shot round trip", () => {
    const shot = { shooter: 1, weapon: 1, origin: [1, 2, 3] as [number, number, number], ends: [[4, 5, 6], [7, 8, 9]] as [number, number, number][] };
    expect(decodeShot(encodeShot(shot))).toEqual(shot);
  });
});

describe("shooting", () => {
  const angle = (a: readonly number[], b: readonly number[]) => Math.acos(Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!));

  test("the T-Gun fires three bullets in a flat, tight fan", () => {
    const cmd = makeInput(77, Button.Fire, 0.3, 0.1);
    const fan = shotDirections(cmd, Gun.T, 0, 1);
    expect(fan).toEqual(shotDirections(cmd, Gun.T, 0, 1));
    expect(fan).toHaveLength(3);
    const [centre] = shotDirections(cmd, Gun.J, 0, 1);
    expect(fan[1]![0]).toBeCloseTo(centre![0], 12);
    expect(angle(fan[0]!, centre!)).toBeCloseTo(WEAPONS[Gun.T]!.fan, 4);
    expect(angle(fan[2]!, centre!)).toBeCloseTo(WEAPONS[Gun.T]!.fan, 4);
    // Horizontal: the outer bullets keep the centre's height.
    expect(fan[0]![1]).toBeCloseTo(centre![1], 3);
  });

  test("the JJ-Gun is accurate for a second, then spreads", () => {
    const [centre] = shotDirections(makeInput(5, Button.Fire, 0, 0), Gun.J, 0, 1);
    for (let seq = 1; seq < 50; seq++) {
      const cmd = makeInput(seq, Button.Fire, 0, 0);
      expect(shotDirections(cmd, Gun.JJ, 0, 60)[0]).toEqual(centre!);
      const late = shotDirections(cmd, Gun.JJ, 0, 200)[0]!;
      expect(angle(late, centre!)).toBeLessThanOrEqual(WEAPONS[Gun.JJ]!.spread + 1e-9);
    }
    const spread = Array.from({ length: 50 }, (_, seq) => angle(shotDirections(makeInput(seq, Button.Fire, 0, 0), Gun.JJ, 0, 200)[0]!, centre!));
    expect(Math.max(...spread)).toBeGreaterThan(WEAPONS[Gun.JJ]!.spread / 2);
  });

  test("hits the head cube, the body, or the wall in front", () => {
    const physics = new ArenaPhysics(rapier);
    const hitbox = physics.createHitbox();
    const target = { id: 1, hitbox, x: -17, y: 1, z: -11 };
    const shooter = { x: -17, y: 1, z: -17 };
    const [ox, oy, oz] = eyeOf(shooter);
    const head = tracePellet(physics, [ox, oy, oz], [0, 0, 1], 100, [target]);
    expect(head.hitId).toBe(1);
    expect(head.head).toBe(true);
    const body = tracePellet(physics, [ox, 0.5, oz], [0, 0, 1], 100, [target]);
    expect(body.hitId).toBe(1);
    expect(body.head).toBe(false);
    // The L cover piece (x -14..-8, from z = -10) stands between (-13.5, -17) and a target at (-13.5, -5).
    const blocked = tracePellet(physics, [-13.5, 0.5, -17], [0, 0, 1], 100, [{ ...target, x: -13.5, z: -5 }]);
    expect(blocked.hitId).toBe(-1);
    expect(blocked.ez).toBeCloseTo(-10, 3);
  });
});

describe("client netcode", () => {
  test("prediction replays to the exact server state", () => {
    const inputs = script(300);
    const server = new ArenaPhysics(rapier), client = new ArenaPhysics(rapier);
    const serverState = spawnState(SPAWNS[0]!);
    const predictor = new Predictor(client, serverState);
    for (const cmd of inputs) predictor.apply(cmd, true);
    // The server is 20 inputs behind the client.
    for (const cmd of inputs.slice(0, 280)) stepPlayer(server, serverState, cmd, true);
    const wire = decodeSnapshot(encodeSnapshot({ tick: 1, ack: 280, phase: "playing", phaseEnd: 0, players: [{
      ...serverState, id: 0, yaw: 0, pitch: 0, alive: true, hp: 100, score: 0, protectedTicks: 0,
    }] })).players[0]!;
    const before = { ...predictor.state };
    predictor.reconcile(wire, 280);
    expect(predictor.lastError).toBe(0);
    expect(predictor.state).toEqual(before);
    expect(predictor.pendingCount).toBe(20);
  });

  test("a misprediction becomes a decaying visual correction", () => {
    const physics = new ArenaPhysics(rapier);
    const start = spawnState(SPAWNS[0]!);
    const predictor = new Predictor(physics, start);
    for (let i = 1; i <= 10; i++) predictor.apply(makeInput(i, Button.Forward, 0, 0, 0), true);
    const rendered = predictor.state.z + predictor.correction.z;
    // The server says we were pushed 0.5 m sideways at input 5.
    const server = { ...start };
    for (let i = 1; i <= 5; i++) stepPlayer(physics, server, makeInput(i, Button.Forward, 0, 0, 0), true);
    server.x += 0.5;
    predictor.reconcile(server, 5);
    expect(predictor.lastError).toBeGreaterThan(0.4);
    expect(predictor.state.z + predictor.correction.z).toBeCloseTo(rendered, 6);
    for (let i = 0; i < 60; i++) predictor.decayCorrection(1 / 60);
    expect(Math.abs(predictor.correction.x)).toBeLessThan(0.001);
  });

  test("interpolates between snapshots and doesn't slide across a respawn", () => {
    const interp = new Interpolator();
    const p = (x: number, alive = true) => ({ id: 1, x, y: 1, z: 0, vx: 0, vy: 0, vz: 0, grounded: true, weapon: 0, cooldown: 0, ammo: 10, reload: 0, trigger: 0, jumpHeld: false, lastWall: 0, yaw: 0, pitch: 0, alive, hp: 10, score: 0, protectedTicks: 0 });
    interp.push({ tick: 10, ack: 0, phase: "playing", phaseEnd: 0, players: [p(0)] });
    interp.push({ tick: 12, ack: 0, phase: "playing", phaseEnd: 0, players: [p(1)] });
    interp.push({ tick: 14, ack: 0, phase: "playing", phaseEnd: 0, players: [p(20)] });
    expect(interp.sample(1, 11)!.x).toBeCloseTo(0.5);
    expect(interp.sample(1, 12.5)!.x).toBe(1);
    expect(interp.sample(1, 13.5)!.x).toBe(20);
    expect(interp.sample(1, 99)!.x).toBe(20);
    expect(interp.sample(2, 11)).toBeNull();
  });

  test("server clock tracks the earliest arrivals", () => {
    const clock = new ServerClock();
    // Server tick t is sent at t * 16.67 ms and arrives 50 ms later ± 20 ms jitter.
    for (let t = 0; t < 600; t += 2) clock.observe(t, t * (1000 / 60) + 50 + ((t * 7919) % 21));
    const now = 600 * (1000 / 60) + 50;
    expect(Math.abs(clock.tick(now) - 600)).toBeLessThan(1.5);
    expect(clock.interpolationDelay()).toBeGreaterThan(3);
  });
});
