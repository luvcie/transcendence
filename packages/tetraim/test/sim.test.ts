import { beforeAll, describe, expect, test } from "bun:test";
import {
  ArenaPhysics, Button, decodeInput, decodeShot, decodeSnapshot, encodeInput, encodeShot, encodeSnapshot,
  eyeOf, loadRapier, makeInput, MOVE_SPEED, quantYaw, shotDirections, SPAWNS, spawnState, stepPlayer, tracePellet,
  WEAPONS, Gun, TetrisKey, type InputCmd, type PlayerState, type Rapier,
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
    // Face -x and run into the wall at x = -24.
    for (let i = 1; i <= 240; i++) stepPlayer(physics, s, makeInput(i, Button.Forward, -Math.PI / 2, 0, 0), true);
    expect(s.x).toBeGreaterThan(-24);
    expect(s.x).toBeLessThan(-23.6);
    expect(Math.abs(s.vx)).toBeLessThan(0.5);
    // Run along the wall instead: full speed.
    for (let i = 241; i <= 300; i++) stepPlayer(physics, s, makeInput(i, Button.Forward, 0, 0, 0), true);
    expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(MOVE_SPEED, 1);
  });

  test("climbs the stairs onto the central platform", () => {
    const physics = new ArenaPhysics(rapier);
    const s = spawnState({ x: 10, y: 1.02, z: 0, yaw: 0 });
    for (let i = 1; i <= 70; i++) stepPlayer(physics, s, makeInput(i, Button.Forward, -Math.PI / 2, 0, 0), true);
    expect(s.y).toBe(3); // feet on the 2 m platform
    expect(s.x).toBeLessThan(3);
    expect(s.vx).toBe(-MOVE_SPEED); // no slowdown on the way up
  });

  test("never walks into the side of a higher step", () => {
    // Recorded from a fuzzer: landing on the middle step while sliding along
    // the top step's side used to leave the player inside it, then let them
    // walk straight through.
    const physics = new ArenaPhysics(rapier);
    const s: PlayerState = { x: 4.25, y: 2.037109375, z: 0.2265625, vx: 0, vy: -3.25, vz: -5.22265625, grounded: false, weapon: 0, cooldown: 0, ammo: 10, reload: 0, trigger: 0 };
    for (let i = 1; i <= 40; i++) {
      stepPlayer(physics, s, makeInput(i, Button.Forward, -2.412, 0, 0), true);
      // The top step spans x 3..4 up to 1.5 m; the player's feet are 1 m below its centre.
      if (s.y - 1 < 1.5 && Math.abs(s.z) < 1.75) expect(s.x - 0.25).toBeGreaterThanOrEqual(4 - 0.003);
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
    expect(decodeInput(encodeInput({ ...cmd, tetris: 32 }))).toBeNull();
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
    const target = { id: 1, hitbox, x: -20, y: 1, z: -10 };
    const shooter = { x: -20, y: 1, z: -20 };
    const [ox, oy, oz] = eyeOf(shooter);
    const head = tracePellet(physics, [ox, oy, oz], [0, 0, 1], 100, [target]);
    expect(head.hitId).toBe(1);
    expect(head.head).toBe(true);
    const body = tracePellet(physics, [ox, 0.5, oz], [0, 0, 1], 100, [target]);
    expect(body.hitId).toBe(1);
    expect(body.head).toBe(false);
    // The L cover block stands between (-15, -12) and the target at x = -15.
    const blocked = tracePellet(physics, [-15, 1, -20], [0, 0, 1], 100, [{ ...target, x: -15 }]);
    expect(blocked.hitId).toBe(-1);
    expect(blocked.ez).toBeCloseTo(-12, 3);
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
    const p = (x: number, alive = true) => ({ id: 1, x, y: 1, z: 0, vx: 0, vy: 0, vz: 0, grounded: true, weapon: 0, cooldown: 0, ammo: 10, reload: 0, trigger: 0, yaw: 0, pitch: 0, alive, hp: 10, score: 0, protectedTicks: 0 });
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
