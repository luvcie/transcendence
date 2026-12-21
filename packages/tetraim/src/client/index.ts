import { SNAPSHOT_EVERY, TICK_MS } from "../constants";
import type { ArenaPhysics } from "../physics";
import type { PlayerSnapshot, Snapshot } from "../protocol";
import { dequantPitch, dequantYaw } from "../quant";
import { copyState, stepPlayer, type InputCmd, type PlayerState } from "../sim";

/**
 * Estimates the server's tick from snapshot arrivals. It tracks the *earliest*
 * plausible arrival: a snapshot that arrives sooner than predicted pulls the
 * estimate up at once, late ones pull it down slowly, so jitter doesn't make
 * the remote player stutter. It also measures jitter, which sizes the
 * interpolation delay.
 */
export class ServerClock {
  private offset: number | undefined;
  private jitter = 0;

  observe(serverTick: number, nowMs: number): void {
    const sample = serverTick - nowMs / TICK_MS;
    if (this.offset === undefined) { this.offset = sample; return; }
    const error = sample - this.offset;
    this.jitter += (Math.abs(error) - this.jitter) * 0.05;
    if (error > 0) this.offset += error * 0.5;
    else this.offset += error * 0.01;
    // A big gap (tab was hidden, long stall) is not jitter: resync.
    if (Math.abs(error) > 30) { this.offset = sample; this.jitter = 0; }
  }

  get ready(): boolean { return this.offset !== undefined; }

  /** Estimated newest server tick that has reached us, fractional. */
  tick(nowMs: number): number {
    return nowMs / TICK_MS + (this.offset ?? 0);
  }

  /** How far behind the newest snapshot to render remote players, in ticks. */
  interpolationDelay(): number {
    return SNAPSHOT_EVERY * 1.5 + 1 + Math.min(10, this.jitter * 2);
  }
}

export interface RemoteView {
  x: number; y: number; z: number;
  yaw: number; pitch: number;
  alive: boolean;
  grounded: boolean;
  weapon: number;
}

interface BufferedSnapshot { tick: number; players: Map<number, PlayerSnapshot> }

/** Entity interpolation: remote players are drawn between two past snapshots. */
export class Interpolator {
  private readonly buffer: BufferedSnapshot[] = [];
  private readonly out: RemoteView = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, alive: false, grounded: false, weapon: 0 };

  push(s: Snapshot): void {
    const last = this.buffer[this.buffer.length - 1];
    if (last && s.tick <= last.tick) return;
    this.buffer.push({ tick: s.tick, players: new Map(s.players.map(p => [p.id, p])) });
    if (this.buffer.length > 40) this.buffer.shift();
  }

  clear(): void { this.buffer.length = 0; }

  get newestTick(): number { return this.buffer[this.buffer.length - 1]?.tick ?? 0; }

  /** The view of a player at a fractional server tick; null if never seen. */
  sample(id: number, renderTick: number): RemoteView | null {
    const buf = this.buffer;
    if (buf.length === 0) return null;
    let i = buf.length - 1;
    while (i > 0 && buf[i]!.tick > renderTick) i--;
    const a = buf[i]!.players.get(id);
    const nextSnap = buf[i + 1];
    const b = nextSnap?.players.get(id);
    if (!a) return b ? this.write(b, b, 0) : null;
    if (!b || renderTick <= buf[i]!.tick) return this.write(a, a, 0);
    const f = Math.min(1, (renderTick - buf[i]!.tick) / (nextSnap!.tick - buf[i]!.tick));
    // A respawn or a death is a teleport: don't slide across the arena.
    if (a.alive !== b.alive || Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 4) return this.write(f < 0.5 ? a : b, f < 0.5 ? a : b, 0);
    return this.write(a, b, f);
  }

  private write(a: PlayerSnapshot, b: PlayerSnapshot, f: number): RemoteView {
    const o = this.out;
    o.x = a.x + (b.x - a.x) * f;
    o.y = a.y + (b.y - a.y) * f;
    o.z = a.z + (b.z - a.z) * f;
    const ya = dequantYaw(a.yaw), yb = dequantYaw(b.yaw);
    let dy = yb - ya;
    if (dy > Math.PI) dy -= Math.PI * 2;
    else if (dy < -Math.PI) dy += Math.PI * 2;
    o.yaw = ya + dy * f;
    o.pitch = dequantPitch(a.pitch) + (dequantPitch(b.pitch) - dequantPitch(a.pitch)) * f;
    o.alive = f < 0.5 ? a.alive : b.alive;
    o.grounded = a.grounded && b.grounded;
    o.weapon = f < 0.5 ? a.weapon : b.weapon;
    return o;
  }
}

interface PendingInput { cmd: InputCmd; canFire: boolean }

/**
 * Client-side prediction for the local player. Inputs are simulated as soon as
 * they are sampled, with the same code the server runs, and kept until the
 * server acknowledges them. Each snapshot rewinds to the server's state and
 * replays what it hasn't seen yet. Any leftover difference is not snapped:
 * it becomes a visual offset that decays over a few frames.
 */
export class Predictor {
  readonly state: PlayerState;
  /** State before the latest tick, for rendering between ticks. */
  readonly previous: PlayerState;
  private readonly pending: PendingInput[] = [];
  /** Visual-only error being smoothed out, added to the rendered position. */
  readonly correction = { x: 0, y: 0, z: 0 };
  /** Size of the last reconciliation error, for diagnostics. */
  lastError = 0;

  constructor(private readonly physics: ArenaPhysics, initial: PlayerState) {
    this.state = copyState(initial, { ...initial });
    this.previous = copyState(initial, { ...initial });
  }

  get pendingCount(): number { return this.pending.length; }
  /** Inputs sent but not yet acknowledged, oldest first. */
  get pendingInputs(): readonly InputCmd[] { return this.pending.map(p => p.cmd); }

  /**
   * Predicts one tick and remembers the input until the server acknowledges
   * it. While dead the input is only remembered: the server still acks it.
   * Returns true if the weapon fires.
   */
  apply(cmd: InputCmd, canFire: boolean, alive = true): boolean {
    this.pending.push({ cmd, canFire });
    if (this.pending.length > 240) this.pending.shift();
    if (!alive) return false;
    copyState(this.state, this.previous);
    return stepPlayer(this.physics, this.state, cmd, canFire);
  }

  /** Drops acknowledged inputs; used while dead, when nothing is predicted. */
  acknowledge(ack: number): void {
    while (this.pending.length > 0 && this.pending[0]!.cmd.seq <= ack) this.pending.shift();
  }

  /**
   * Rewinds to the server's state for the last acknowledged input and replays
   * the rest. A dead player is simply placed where the server says.
   * Returns true when the player was teleported (spawn, respawn) rather than corrected.
   */
  reconcile(server: PlayerState, ack: number, alive = true): boolean {
    this.acknowledge(ack);
    if (!alive) { this.place(server); return false; }
    const bx = this.state.x, by = this.state.y, bz = this.state.z;
    copyState(server, this.state);
    for (const { cmd, canFire } of this.pending) stepPlayer(this.physics, this.state, cmd, canFire);
    const ex = bx - this.state.x, ey = by - this.state.y, ez = bz - this.state.z;
    this.lastError = Math.hypot(ex, ey, ez);
    if (this.lastError === 0) return false;
    // A teleport (respawn) isn't an error to smooth over.
    if (this.lastError > 3) { this.place(this.state); return true; }
    this.previous.x -= ex; this.previous.y -= ey; this.previous.z -= ez;
    this.correction.x += ex; this.correction.y += ey; this.correction.z += ez;
    return false;
  }

  /** Moves the player without smoothing. */
  private place(to: PlayerState): void {
    copyState(to, this.state);
    copyState(to, this.previous);
    this.correction.x = this.correction.y = this.correction.z = 0;
  }

  /** Decays the visual correction; call once per rendered frame. */
  decayCorrection(dtSeconds: number): void {
    const k = Math.exp(-dtSeconds * 12);
    this.correction.x *= k; this.correction.y *= k; this.correction.z *= k;
    if (Math.abs(this.correction.x) + Math.abs(this.correction.y) + Math.abs(this.correction.z) < 1e-4) {
      this.correction.x = this.correction.y = this.correction.z = 0;
    }
  }
}
