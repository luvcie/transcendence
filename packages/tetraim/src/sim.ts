import type { SpawnPoint } from "./arena";
import {
  AIR_ACCEL, Button, DT, EYE_OFFSET, GRAVITY, GROUND_ACCEL, JUMP_SPEED, MAX_FALL_SPEED, MOVE_SPEED,
  SPRINT_FACTOR, WALL_JUMP_SPEED, WALL_KICK_SPEED,
} from "./constants";
import type { ArenaPhysics, Hitbox } from "./physics";
import { dequantPitch, dequantYaw, quantPitch, quantYaw, snapPos, snapVel } from "./quant";
import { pelletOffsets, WEAPON_SWITCH_TICKS, WEAPONS } from "./weapons";

/** Everything the movement and weapon simulation of one player needs. */
export interface PlayerState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  grounded: boolean;
  weapon: number;
  /** Ticks until the current weapon may fire. */
  cooldown: number;
  ammo: number;
  /** Ticks left until the magazine is full again; 0 when not reloading. */
  reload: number;
  /** How many ticks in a row the fire button has been held. */
  trigger: number;
  /** Jump was held last tick: a wall jump needs a fresh press. */
  jumpHeld: boolean;
  /** The WallSide last kicked off since landing, or 0. */
  lastWall: number;
}

/**
 * One tick of player intent. yaw and pitch are already quantised (see quant.ts)
 * so that the client predicts with exactly the angles the server will use.
 */
export interface InputCmd {
  seq: number;
  buttons: number;
  yaw: number;
  pitch: number;
  /** Keys for the player's tetris board (see TetrisKey). */
  tetris: number;
  /** The server tick the client was displaying the opponent at, × VIEW_TICK_SCALE. */
  viewTick: number;
}

/** A freshly spawned player, holding a loaded J-Gun. */
export function spawnState(spawn: SpawnPoint): PlayerState {
  return {
    x: snapPos(spawn.x), y: snapPos(spawn.y), z: snapPos(spawn.z), vx: 0, vy: 0, vz: 0, grounded: false,
    weapon: 0, cooldown: 0, ammo: WEAPONS[0]!.magazine, reload: 0, trigger: 0, jumpHeld: false, lastWall: 0,
  };
}

/** Hands the player a loaded gun, which takes a moment to raise. */
export function equip(s: PlayerState, weapon: number): void {
  s.weapon = weapon;
  s.ammo = WEAPONS[weapon]!.magazine;
  s.reload = 0;
  s.cooldown = WEAPON_SWITCH_TICKS;
}

export function copyState(from: PlayerState, to: PlayerState): PlayerState {
  to.x = from.x; to.y = from.y; to.z = from.z;
  to.vx = from.vx; to.vy = from.vy; to.vz = from.vz;
  to.grounded = from.grounded; to.weapon = from.weapon; to.cooldown = from.cooldown;
  to.ammo = from.ammo; to.reload = from.reload; to.trigger = from.trigger;
  to.jumpHeld = from.jumpHeld; to.lastWall = from.lastWall;
  return to;
}

/** The way to kick off each WallSide (see ArenaPhysics.wallSide). */
const WALL_NORMALS: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

function approach(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  return Math.abs(d) <= maxDelta ? target : current + Math.sign(d) * maxDelta;
}

/**
 * Advances one player by one fixed tick. Returns true if the player fires this
 * tick. Deterministic: the server and the client prediction both call
 * exactly this, on the same arena.
 */
export function stepPlayer(physics: ArenaPhysics, s: PlayerState, cmd: InputCmd, canFire: boolean): boolean {
  const gun = WEAPONS[s.weapon]!;
  if (s.cooldown > 0) s.cooldown--;
  if (s.reload > 0 && --s.reload === 0) s.ammo = gun.magazine;
  const firing = (cmd.buttons & Button.Fire) !== 0;
  s.trigger = firing ? Math.min(s.trigger + 1, 6000) : 0;
  if (cmd.buttons & Button.Reload && s.reload === 0 && s.ammo < gun.magazine) s.reload = gun.reloadTicks;

  const yaw = dequantYaw(cmd.yaw);
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const b = cmd.buttons;
  const forward = (b & Button.Forward ? 1 : 0) - (b & Button.Back ? 1 : 0);
  const strafe = (b & Button.Right ? 1 : 0) - (b & Button.Left ? 1 : 0);
  let wx = sin * forward + cos * strafe;
  let wz = cos * forward - sin * strafe;
  const len = Math.hypot(wx, wz);
  const speed = b & Button.Sprint ? MOVE_SPEED * SPRINT_FACTOR : MOVE_SPEED;
  if (len > 0) { wx = (wx / len) * speed; wz = (wz / len) * speed; }

  // Accelerate the horizontal velocity towards the wished velocity as a vector,
  // so diagonal changes are as fast as straight ones.
  const accel = (s.grounded ? GROUND_ACCEL : AIR_ACCEL) * DT;
  const ddx = wx - s.vx, ddz = wz - s.vz;
  const dlen = Math.hypot(ddx, ddz);
  if (dlen <= accel) { s.vx = wx; s.vz = wz; }
  else { s.vx += (ddx / dlen) * accel; s.vz += (ddz / dlen) * accel; }

  const jump = (b & Button.Jump) !== 0;
  const pressed = jump && !s.jumpHeld;
  s.jumpHeld = jump;
  if (s.grounded) s.lastWall = 0;
  if (s.grounded && jump) s.vy = JUMP_SPEED;
  else {
    s.vy = approach(s.vy, -MAX_FALL_SPEED, GRAVITY * DT);
    const side = pressed ? physics.wallSide(s.x, s.y, s.z) : 0;
    if (side !== 0 && side !== s.lastWall) {
      // Kick off: up, and away from the wall at least WALL_KICK_SPEED.
      const [nx, nz] = WALL_NORMALS[side]!;
      s.lastWall = side;
      s.vy = WALL_JUMP_SPEED;
      const away = s.vx * nx + s.vz * nz;
      if (away < WALL_KICK_SPEED) { s.vx += (WALL_KICK_SPEED - away) * nx; s.vz += (WALL_KICK_SPEED - away) * nz; }
    }
  }

  const wx2 = s.vx * DT, wz2 = s.vz * DT;
  const m = physics.move(s.x, s.y, s.z, wx2, s.vy * DT, wz2, s.grounded);
  const movedX = m.x - s.x, movedZ = m.z - s.z;
  s.x = snapPos(m.x);
  s.y = snapPos(m.y);
  s.z = snapPos(m.z);
  s.grounded = m.grounded && s.vy <= 0;
  if (s.grounded || (m.hitCeiling && s.vy > 0)) s.vy = 0;
  // A wall absorbs the blocked part of the velocity so we don't keep pushing.
  if (Math.abs(movedX) < Math.abs(wx2) - 1e-6) s.vx = movedX / DT;
  if (Math.abs(movedZ) < Math.abs(wz2) - 1e-6) s.vz = movedZ / DT;
  s.vx = snapVel(s.vx);
  s.vy = snapVel(s.vy);
  s.vz = snapVel(s.vz);

  if (!canFire || !firing || s.cooldown > 0 || s.reload > 0) return false;
  if (s.ammo < gun.ammoPerShot) {
    // Pulling the trigger on an empty magazine reloads it.
    s.reload = gun.reloadTicks;
    return false;
  }
  s.ammo -= gun.ammoPerShot;
  s.cooldown = gun.cooldownTicks;
  if (s.ammo < gun.ammoPerShot) s.reload = gun.reloadTicks;
  return true;
}

/** Aim direction for quantised yaw/pitch: +z forward at yaw 0, +y up, positive pitch looks up. */
export function aimVector(yawQ: number, pitchQ: number): [number, number, number] {
  const yaw = dequantYaw(yawQ), pitch = dequantPitch(pitchQ);
  const cp = Math.cos(pitch);
  return [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp];
}

/** Unit direction of every bullet of a shot; triggerTicks is the shooter's PlayerState.trigger. */
export function shotDirections(
  cmd: Pick<InputCmd, "seq" | "yaw" | "pitch">, weapon: number, playerId: number, triggerTicks: number,
): [number, number, number][] {
  const def = WEAPONS[weapon]!;
  const [fx, fy, fz] = aimVector(cmd.yaw, cmd.pitch);
  const yaw = dequantYaw(cmd.yaw), pitch = dequantPitch(cmd.pitch);
  // Right and up vectors of the view.
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const ux = -Math.sin(yaw) * Math.sin(pitch), uy = Math.cos(pitch), uz = -Math.cos(yaw) * Math.sin(pitch);
  return pelletOffsets(def, cmd.seq, playerId, triggerTicks).map(([a, b]) => {
    const x = fx + rx * a + ux * b, y = fy + uy * b, z = fz + rz * a + uz * b;
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  });
}

export const eyeOf = (s: { x: number; y: number; z: number }): [number, number, number] => [s.x, s.y + EYE_OFFSET, s.z];

export interface ShotTarget {
  readonly id: number;
  readonly hitbox: Hitbox;
  readonly x: number; readonly y: number; readonly z: number;
}

export interface PelletResult {
  /** Where the pellet stopped. */
  ex: number; ey: number; ez: number;
  hitId: number;
  head: boolean;
}

/** Traces one hitscan pellet against the arena and the given targets. */
export function tracePellet(
  physics: ArenaPhysics, origin: readonly [number, number, number], dir: readonly [number, number, number],
  range: number, targets: readonly ShotTarget[],
): PelletResult {
  const [ox, oy, oz] = origin, [dx, dy, dz] = dir;
  let best = physics.rayToWorld(ox, oy, oz, dx, dy, dz, range);
  let hitId = -1, head = false;
  for (const t of targets) {
    t.hitbox.place(t.x, t.y, t.z);
    const h = physics.rayToCollider(t.hitbox.head, ox, oy, oz, dx, dy, dz, best);
    if (h >= 0 && h < best) { best = h; hitId = t.id; head = true; }
    const bd = physics.rayToCollider(t.hitbox.body, ox, oy, oz, dx, dy, dz, best);
    if (bd >= 0 && bd < best) { best = bd; hitId = t.id; head = false; }
  }
  return { ex: ox + dx * best, ey: oy + dy * best, ez: oz + dz * best, hitId, head };
}

export function makeInput(seq: number, buttons: number, yaw: number, pitch: number, tetris = 0, viewTick = 0): InputCmd {
  return { seq, buttons, yaw: quantYaw(yaw), pitch: quantPitch(pitch), tetris, viewTick };
}
