import { Piece, type PieceId } from "@42tris/core";
import { MAX_HP, TICK_RATE } from "./constants";

/** Cells of a tetromino in its spawn orientation (x right, y up), for HUD icons. */
export type PieceCells = readonly (readonly [number, number])[];

export interface WeaponDef {
  readonly name: string;
  /** HUD icon. */
  readonly cells: PieceCells;
  readonly color: string;
  /** The gun's model, a file in packages/tetraim/guns. */
  readonly model: string;
  /** Damage of one bullet to the body, and to the head (the top cube). */
  readonly damage: number;
  readonly headDamage: number;
  readonly cooldownTicks: number;
  /** Fires while the button is held; otherwise every shot needs a click. */
  readonly automatic: boolean;
  readonly magazine: number;
  readonly ammoPerShot: number;
  readonly reloadTicks: number;
  /** Bullets per shot, spread horizontally `fan` radians apart. */
  readonly pellets: number;
  readonly fan: number;
  /** Random spread, in radians, once the trigger has been held for bloomAfterTicks. */
  readonly spread: number;
  readonly bloomAfterTicks: number;
  readonly range: number;
}

const RELOAD = Math.round(TICK_RATE * 1.5);

export const Gun = { J: 0, T: 1, JJ: 2, S: 3, Square: 4, I: 5, QuadI: 6 } as const;

/** Indexed by Gun. The J-Gun is everyone's default, and what they respawn with. */
export const WEAPONS: readonly WeaponDef[] = [
  {
    name: "J-Gun", cells: [[0, 1], [0, 0], [1, 0], [2, 0]], color: "#3b82f6", model: "J_Gun.glb",
    damage: 1, headDamage: 3, cooldownTicks: 15, automatic: false,
    magazine: 10, ammoPerShot: 1, reloadTicks: RELOAD,
    pellets: 1, fan: 0, spread: 0, bloomAfterTicks: 0, range: 150,
  },
  {
    name: "T-Gun", cells: [[0, 0], [1, 0], [2, 0], [1, 1]], color: "#a855f7", model: "T-Gun.glb",
    damage: 1, headDamage: 3, cooldownTicks: 15, automatic: false,
    magazine: 30, ammoPerShot: 3, reloadTicks: RELOAD,
    pellets: 3, fan: 0.035, spread: 0, bloomAfterTicks: 0, range: 120,
  },
  {
    name: "JJ-Gun", cells: [[0, 1], [0, 0], [1, 0], [2, 0]], color: "#6366f1", model: "JJ-Gun.glb",
    damage: 1, headDamage: 2, cooldownTicks: 6, automatic: true,
    magazine: 30, ammoPerShot: 1, reloadTicks: RELOAD,
    pellets: 1, fan: 0, spread: 0.035, bloomAfterTicks: TICK_RATE, range: 150,
  },
  {
    name: "S-Gun", cells: [[0, 0], [1, 0], [1, 1], [2, 1]], color: "#22c55e", model: "S-Gun.glb",
    damage: 3, headDamage: 5, cooldownTicks: 10, automatic: false,
    magazine: 12, ammoPerShot: 1, reloadTicks: RELOAD,
    pellets: 1, fan: 0, spread: 0, bloomAfterTicks: 0, range: 150,
  },
  {
    name: "Square-Gun", cells: [[0, 0], [1, 0], [0, 1], [1, 1]], color: "#eab308", model: "Square-Gun.glb",
    damage: 5, headDamage: 10, cooldownTicks: 60, automatic: false,
    magazine: 5, ammoPerShot: 1, reloadTicks: RELOAD,
    pellets: 1, fan: 0, spread: 0, bloomAfterTicks: 0, range: 150,
  },
  {
    name: "I-Gun", cells: [[0, 0], [1, 0], [2, 0], [3, 0]], color: "#22d3ee", model: "I-Gun.glb",
    damage: MAX_HP, headDamage: MAX_HP, cooldownTicks: 30, automatic: false,
    magazine: 1, ammoPerShot: 1, reloadTicks: 2 * (RELOAD + TICK_RATE),
    pellets: 1, fan: 0, spread: 0, bloomAfterTicks: 0, range: 300,
  },
  // The reward for a tetris (4 lines at once): the I-Gun firing twice as fast, 4 rounds.
  {
    name: "Quad I-Gun", cells: [[0, 0], [1, 0], [2, 0], [3, 0]], color: "#a5f3fc", model: "I-Gun.glb",
    damage: MAX_HP, headDamage: MAX_HP, cooldownTicks: 15, automatic: false,
    magazine: 4, ammoPerShot: 1, reloadTicks: 2 * (RELOAD + TICK_RATE),
    pellets: 1, fan: 0, spread: 0, bloomAfterTicks: 0, range: 300,
  },
];

/**
 * The gun a player gets when a piece brings their cleared lines to a multiple
 * of LINES_PER_UPGRADE. Mirror pieces share a gun: J and L give the JJ-Gun,
 * S and Z the S-Gun. Clearing four lines at once gives the Quad I-Gun instead.
 */
export const GUN_FOR_PIECE: Readonly<Record<PieceId, number>> = {
  [Piece.I]: Gun.I,
  [Piece.T]: Gun.T,
  [Piece.J]: Gun.JJ,
  [Piece.L]: Gun.JJ,
  [Piece.S]: Gun.S,
  [Piece.Z]: Gun.S,
  [Piece.O]: Gun.Square,
};

/** A new gun takes this long to raise before it fires. */
export const WEAPON_SWITCH_TICKS = Math.round(TICK_RATE * 0.3);
/** Holding the trigger this much longer than bloomAfterTicks reaches the full spread. */
const BLOOM_RAMP_TICKS = Math.round(TICK_RATE * 0.5);

/**
 * Deterministic bullet directions, as [right, up] offsets in radians: server
 * and shooter derive identical ones from the input sequence number, so a
 * predicted tracer lands where the server's ray went.
 */
export function pelletOffsets(weapon: WeaponDef, seq: number, playerId: number, triggerTicks: number): [number, number][] {
  const out: [number, number][] = [];
  let state = (seq * 2654435761 + playerId * 97 + 1) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bloom = weapon.spread > 0 && triggerTicks > weapon.bloomAfterTicks
    ? weapon.spread * Math.min(1, (triggerTicks - weapon.bloomAfterTicks) / BLOOM_RAMP_TICKS) : 0;
  for (let i = 0; i < weapon.pellets; i++) {
    let a = (i - (weapon.pellets - 1) / 2) * weapon.fan, b = 0;
    if (bloom > 0) {
      // Uniform over a disc so bullets don't clump at the centre.
      const r = Math.sqrt(next()) * bloom;
      const t = next() * Math.PI * 2;
      a += Math.cos(t) * r;
      b += Math.sin(t) * r;
    }
    out.push([a, b]);
  }
  return out;
}
