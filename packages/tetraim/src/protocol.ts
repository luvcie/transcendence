import { Packr } from "msgpackr";
import type { InputCmd, PlayerState } from "./sim";
import { TETRIS_KEY_MASK, type TetrisSync } from "./tetris";
import { dequantPos, dequantVel, quantPos, quantVel } from "./quant";
import { DROP_TYPES, type Cell3, type Drop } from "./drops";

/**
 * Wire protocol. Every gameplay message travels as a Colyseus "bytes" message
 * whose payload is MessagePack, so the shape is a flat array of small integers:
 * no field names, no floats. A snapshot is ~30 bytes per player. The one
 * exception is the tetris board, sent as the engine's save state when a piece
 * locks (~1.2 KB, to its owner only).
 */
export const Msg = {
  // client → server
  Input: 1,
  Rematch: 2,
  // server → client
  Welcome: 10,
  Snapshot: 11,
  Shot: 12,
  Hit: 13,
  Kill: 14,
  Roster: 15,
  Phase: 16,
  /** The receiving player's own tetris board, to resynchronise its prediction. */
  Tetris: 17,
  /** A player cleared enough lines for a new gun. */
  Upgrade: 18,
  /** Pieces falling into the arena: new ones, or (reset) the whole list. */
  Drops: 19,
} as const;

export type Phase = "waiting" | "countdown" | "playing" | "ended";
const PHASES: readonly Phase[] = ["waiting", "countdown", "playing", "ended"];

const packr = new Packr({ useRecords: false, mapsAsObjects: true, variableMapSize: true });
export const pack = (value: unknown): Uint8Array => packr.pack(value);
export const unpack = <T>(bytes: Uint8Array): T => packr.unpack(bytes) as T;

// ── input ──────────────────────────────────────────────────────────────────
export function encodeInput(c: InputCmd): Uint8Array {
  return pack([c.seq, c.buttons, c.yaw, c.pitch, c.tetris, c.viewTick]);
}

export function decodeInput(bytes: Uint8Array): InputCmd | null {
  let a: unknown;
  try { a = unpack<unknown>(bytes); } catch { return null; }
  if (!Array.isArray(a) || a.length !== 6 || !a.every(n => Number.isSafeInteger(n))) return null;
  const [seq, buttons, yaw, pitch, tetris, viewTick] = a as number[];
  if (seq! < 0 || buttons! < 0 || buttons! > 255 || yaw! < 0 || yaw! > 65535 || Math.abs(pitch!) > 16000
    || tetris! < 0 || tetris! > TETRIS_KEY_MASK || viewTick! < 0) return null;
  return { seq: seq!, buttons: buttons!, yaw: yaw!, pitch: pitch!, tetris: tetris!, viewTick: viewTick! };
}

// ── snapshot ───────────────────────────────────────────────────────────────
export interface PlayerSnapshot extends PlayerState {
  id: number;
  yaw: number; // quantised
  pitch: number; // quantised
  alive: boolean;
  hp: number;
  score: number;
  /** Remaining spawn protection, in ticks. */
  protectedTicks: number;
}

export interface Snapshot {
  tick: number;
  /** Last input sequence of the receiving client the server has simulated. */
  ack: number;
  phase: Phase;
  /** Tick at which the current phase changes (countdown end, respawn…); 0 if none. */
  phaseEnd: number;
  players: PlayerSnapshot[];
}

const FLAG_GROUNDED = 1, FLAG_ALIVE = 2, FLAG_JUMP_HELD = 4;
/** The side last kicked off (0–4) sits above the flags. */
const WALL_SHIFT = 3;

export function encodeSnapshot(s: Snapshot): Uint8Array {
  return pack([s.tick, s.ack, PHASES.indexOf(s.phase), s.phaseEnd, s.players.map(p => [
    p.id, quantPos(p.x), quantPos(p.y), quantPos(p.z), quantVel(p.vx), quantVel(p.vy), quantVel(p.vz),
    p.yaw, p.pitch, (p.grounded ? FLAG_GROUNDED : 0) | (p.alive ? FLAG_ALIVE : 0) | (p.jumpHeld ? FLAG_JUMP_HELD : 0) | (p.lastWall << WALL_SHIFT),
    p.weapon, p.cooldown, p.hp, p.score, p.protectedTicks, p.ammo, p.reload, p.trigger,
  ])]);
}

export function decodeSnapshot(bytes: Uint8Array): Snapshot {
  const [tick, ack, phase, phaseEnd, players] = unpack<[number, number, number, number, number[][]]>(bytes);
  return {
    tick, ack, phase: PHASES[phase]!, phaseEnd,
    players: players.map(([id, x, y, z, vx, vy, vz, yaw, pitch, flags, weapon, cooldown, hp, score, protectedTicks, ammo, reload, trigger]) => ({
      id: id!, x: dequantPos(x!), y: dequantPos(y!), z: dequantPos(z!),
      vx: dequantVel(vx!), vy: dequantVel(vy!), vz: dequantVel(vz!),
      yaw: yaw!, pitch: pitch!, grounded: (flags! & FLAG_GROUNDED) !== 0, alive: (flags! & FLAG_ALIVE) !== 0,
      jumpHeld: (flags! & FLAG_JUMP_HELD) !== 0, lastWall: (flags! >> WALL_SHIFT) & 7,
      weapon: weapon!, cooldown: cooldown!, hp: hp!, score: score!, protectedTicks: protectedTicks!,
      ammo: ammo!, reload: reload!, trigger: trigger!,
    })),
  };
}

// ── events ─────────────────────────────────────────────────────────────────
export interface WelcomeMsg { id: number; tick: number; roomId: string }
export interface RosterEntry { id: number; name: string }
/** A shot fired by another player, for its tracers and sound. */
export interface ShotMsg { shooter: number; weapon: number; origin: [number, number, number]; ends: [number, number, number][] }
/** Sent to the shooter when the server confirms damage. */
export interface HitMsg { target: number; damage: number; head: boolean; killed: boolean }
export interface KillMsg { killer: number; victim: number; weapon: number; head: boolean }
/** Why a match ended. */
export const EndReason = { None: 0, Frags: 1, TopOut: 2, Forfeit: 3 } as const;
export type EndReason = (typeof EndReason)[keyof typeof EndReason];
export interface PhaseMsg { phase: Phase; endTick: number; winner: number; reason: EndReason }
export interface UpgradeMsg { player: number; weapon: number; piece: number }

export const encodeWelcome = (m: WelcomeMsg) => pack([m.id, m.tick, m.roomId]);
export function decodeWelcome(b: Uint8Array): WelcomeMsg {
  const [id, tick, roomId] = unpack<[number, number, string]>(b);
  return { id, tick, roomId };
}

export const encodeRoster = (r: RosterEntry[]) => pack(r.map(e => [e.id, e.name]));
export const decodeRoster = (b: Uint8Array): RosterEntry[] => unpack<[number, string][]>(b).map(([id, name]) => ({ id, name }));

export function encodeShot(m: ShotMsg): Uint8Array {
  return pack([m.shooter, m.weapon, m.origin.map(quantPos), m.ends.flatMap(e => e.map(quantPos))]);
}
export function decodeShot(b: Uint8Array): ShotMsg {
  const [shooter, weapon, origin, flat] = unpack<[number, number, number[], number[]]>(b);
  const ends: [number, number, number][] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) ends.push([dequantPos(flat[i]!), dequantPos(flat[i + 1]!), dequantPos(flat[i + 2]!)]);
  return { shooter, weapon, origin: origin.map(dequantPos) as [number, number, number], ends };
}

export const encodeHit = (m: HitMsg) => pack([m.target, m.damage, m.head ? 1 : 0, m.killed ? 1 : 0]);
export function decodeHit(b: Uint8Array): HitMsg {
  const [target, damage, head, killed] = unpack<number[]>(b);
  return { target: target!, damage: damage!, head: head === 1, killed: killed === 1 };
}

export const encodeKill = (m: KillMsg) => pack([m.killer, m.victim, m.weapon, m.head ? 1 : 0]);
export function decodeKill(b: Uint8Array): KillMsg {
  const [killer, victim, weapon, head] = unpack<number[]>(b);
  return { killer: killer!, victim: victim!, weapon: weapon!, head: head === 1 };
}

export const encodePhase = (m: PhaseMsg) => pack([PHASES.indexOf(m.phase), m.endTick, m.winner, m.reason]);
export function decodePhase(b: Uint8Array): PhaseMsg {
  const [phase, endTick, winner, reason] = unpack<number[]>(b);
  return { phase: PHASES[phase!]!, endTick: endTick!, winner: winner!, reason: (reason ?? 0) as EndReason };
}

export const encodeUpgrade = (m: UpgradeMsg) => pack([m.player, m.weapon, m.piece]);
export interface DropsMsg { reset: boolean; drops: Drop[] }

const DROP_FIELDS = 6 + 12;
/** Each drop is 18 small integers: id, type, x, z, start tick, landing height, then 4 × 3 cell offsets. */
export const encodeDrops = (m: DropsMsg) => pack([m.reset ? 1 : 0, ...m.drops.flatMap(d =>
  [d.id, d.type, d.x, d.z, d.startTick, d.landY, ...d.cells.flat()])]);
export function decodeDrops(b: Uint8Array): DropsMsg | null {
  let v: unknown;
  try { v = unpack<unknown>(b); } catch { return null; }
  if (!Array.isArray(v) || (v.length - 1) % DROP_FIELDS !== 0 || !v.every(n => Number.isSafeInteger(n))) return null;
  const f = v as number[];
  const drops: Drop[] = [];
  for (let i = 1; i < f.length; i += DROP_FIELDS) {
    const cells: Cell3[] = [];
    for (let c = 0; c < 4; c++) cells.push([f[i + 6 + c * 3]!, f[i + 7 + c * 3]!, f[i + 8 + c * 3]!]);
    if (f[i + 1]! < 0 || f[i + 1]! >= DROP_TYPES.length || cells.some(c => c.some(n => n < 0 || n > 3))) return null;
    drops.push({ id: f[i]!, type: f[i + 1]!, x: f[i + 2]!, z: f[i + 3]!, startTick: f[i + 4]!, landY: f[i + 5]!, cells });
  }
  return { reset: f[0] === 1, drops };
}

export function decodeUpgrade(b: Uint8Array): UpgradeMsg {
  const [player, weapon, piece] = unpack<number[]>(b);
  return { player: player!, weapon: weapon!, piece: piece! };
}

/** The board travels as the engine's own exact save format. */
export const encodeTetris = (m: TetrisSync) => pack([m.seq, m.held, m.lines, m.progress, m.state]);
export function decodeTetris(b: Uint8Array): TetrisSync {
  const [seq, held, lines, progress, state] = unpack<[number, number, number, number, TetrisSync["state"]]>(b);
  return { seq, held, lines, progress, state };
}

export const MAX_NAME_LENGTH = 16;
export function cleanName(name: unknown): string {
  const text = typeof name === "string" ? name.replace(/[\p{C}]/gu, "").trim().slice(0, MAX_NAME_LENGTH) : "";
  return text || "Player";
}
