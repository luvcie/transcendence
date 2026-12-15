import { TICK_RATE } from "./constants";

/** Cells of a tetromino in its spawn orientation (x right, y up). */
export type PieceCells = readonly (readonly [number, number])[];

export interface WeaponDef {
  readonly name: string;
  /** The weapon model is this tetromino, built from cubes. */
  readonly piece: "T" | "S" | "L" | "O" | "J" | "Z";
  readonly cells: PieceCells;
  readonly color: string;
  readonly damage: number;
  readonly headMultiplier: number;
  readonly cooldownTicks: number;
  readonly pellets: number;
  /** Max deviation from the aim direction, in radians. */
  readonly spread: number;
  readonly range: number;
  readonly automatic: boolean;
}

export const WEAPONS: readonly WeaponDef[] = [
  {
    name: "T-Rifle", piece: "T", cells: [[0, 0], [1, 0], [2, 0], [1, 1]], color: "#a64dff",
    damage: 14, headMultiplier: 1.75, cooldownTicks: 6, pellets: 1, spread: 0.006, range: 120, automatic: true,
  },
  {
    name: "S-Scatter", piece: "S", cells: [[0, 0], [1, 0], [1, 1], [2, 1]], color: "#3ddc5a",
    damage: 9, headMultiplier: 1.25, cooldownTicks: 48, pellets: 9, spread: 0.075, range: 35, automatic: false,
  },
  {
    name: "L-Rail", piece: "L", cells: [[0, 0], [1, 0], [2, 0], [2, 1]], color: "#ff9a1f",
    damage: 70, headMultiplier: 2, cooldownTicks: 75, pellets: 1, spread: 0, range: 250, automatic: false,
  },
];

export const WEAPON_SWITCH_TICKS = Math.round(TICK_RATE * 0.3);

/**
 * Deterministic pellet spread: server and shooter derive identical directions
 * from the input sequence number, so a predicted tracer lands where the
 * server's ray went.
 */
export function pelletOffsets(weapon: WeaponDef, seq: number, playerId: number): [number, number][] {
  const out: [number, number][] = [];
  let state = (seq * 2654435761 + playerId * 97 + 1) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < weapon.pellets; i++) {
    if (weapon.spread === 0) { out.push([0, 0]); continue; }
    // Uniform over a disc so pellets don't clump at the centre.
    const r = Math.sqrt(next()) * weapon.spread;
    const a = next() * Math.PI * 2;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}
