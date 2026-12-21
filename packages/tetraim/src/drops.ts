import { ARENA, ARENA_HALF, PIECE_SHAPES, rotations, TERRAIN_CUBE, type PieceType } from "./arena";
import { TICK_RATE } from "./constants";

/**
 * Once a match starts, tetrominoes fall from the sky into the arena and stay
 * where they land, slowly piling up into chaos.
 *
 * A drop falls the way a tetris piece does: a whole row at a time, never
 * smoothly. Its height is a pure function of the server tick, so the server,
 * every client and every client's physics agree on where it is without
 * streaming positions. Where it lands is decided when it appears, from a
 * heightmap of one column per terrain cube, like a piece dropping onto a
 * tetris stack. Positions and heights are in metres, on the TERRAIN_CUBE grid.
 */

export const DROP_TYPES: readonly PieceType[] = ["I", "O", "T", "S", "Z", "J", "L"];
/** Height of a drop's lowest cubes when it appears, twice the walls' height. */
export const DROP_START_Y = 40;
/** A drop falls one row (one 2 m cube) every this many ticks: 4 rows, 8 m, a second. */
export const DROP_STEP_TICKS = 15;
/** The first drop comes this long after the match starts, then one every DROP_EVERY_TICKS. */
export const DROP_FIRST_TICKS = 3 * TICK_RATE;
export const DROP_EVERY_TICKS = 1.5 * TICK_RATE;
/**
 * Several drops are in the air at once. Each falls DROP_EVERY_TICKS behind the
 * one before, which is more rows than the tallest piece, so two falling
 * pieces never meet: a later one over the same spot lands on the earlier one.
 */
export const DROP_GAP_ROWS = DROP_EVERY_TICKS / DROP_STEP_TICKS;
/** Drops never pile higher than this, far under the walls. */
export const DROP_MAX_TOP = 8;
/** Pieces already lying around the arena when a match starts. */
export const SCATTER_PIECES = 24;
/** Scattered pieces stay low (a jump or two up) and this far from every spawn point. */
const SCATTER_MAX_TOP = 4;
const SCATTER_SPAWN_CLEARANCE = 3;
/** Kill message weapon for a player crushed by a drop (their own id as killer). */
export const CRUSHED = 255;

const C = TERRAIN_CUBE;
/** Columns along each side of the arena. */
const GRID = (2 * ARENA_HALF) / C;

export type Cell3 = readonly [number, number, number];

export interface Drop {
  readonly id: number;
  /** Index into DROP_TYPES. */
  readonly type: number;
  /** Whole-cube offsets (in cubes) of the four cubes from the piece's minimum corner. */
  readonly cells: readonly Cell3[];
  /** Minimum corner of the piece, in metres, on the TERRAIN_CUBE grid. */
  readonly x: number;
  readonly z: number;
  /** Server tick the drop appeared at DROP_START_Y. */
  readonly startTick: number;
  /** Height of its lowest cubes once landed. */
  readonly landY: number;
}

/** Height of a drop's lowest cubes at a server tick: whole rows only. */
export function dropY(d: Drop, tick: number): number {
  const rows = Math.max(0, Math.floor((tick - d.startTick) / DROP_STEP_TICKS));
  return Math.max(d.landY, DROP_START_Y - rows * C);
}

/** The server tick a drop comes to rest. */
export function dropLandTick(d: Drop): number {
  return d.startTick + ((DROP_START_Y - d.landY) / C) * DROP_STEP_TICKS;
}

/** Minimum corners of a drop's four cubes with its lowest cubes at height y. */
export function dropCubes(d: Drop, y: number): Cell3[] {
  return d.cells.map(([a, b, c]) => [d.x + a * C, y + b * C, d.z + c * C] as const);
}

/** Every way a piece can fall: lying flat, or standing up facing x or z. */
export const DROP_ORIENTATIONS: readonly { type: number; cells: readonly Cell3[] }[] = DROP_TYPES.flatMap((type, index) =>
  rotations(PIECE_SHAPES[type]).flatMap(shape => [
    { type: index, cells: shape.map(([a, b]) => [a, 0, b] as const) },
    { type: index, cells: shape.map(([a, b]) => [a, b, 0] as const) },
    { type: index, cells: shape.map(([a, b]) => [0, b, a] as const) },
  ]));

/**
 * The top of the pile in every column of the arena: the floor, the
 * cover, and every drop, counted from the moment it appears so later drops
 * land on top of it.
 */
export class DropField {
  private readonly heights = new Float64Array(GRID * GRID);

  constructor() { this.reset(); }

  /** Back to the bare arena. */
  reset(): void {
    this.heights.fill(0);
    for (const b of ARENA) {
      if (b.kind !== "cover") continue;
      const top = b.y + b.hy;
      for (let i = Math.floor((b.x - b.hx + ARENA_HALF) / C); i < Math.ceil((b.x + b.hx + ARENA_HALF) / C); i++) {
        for (let j = Math.floor((b.z - b.hz + ARENA_HALF) / C); j < Math.ceil((b.z + b.hz + ARENA_HALF) / C); j++) {
          const k = j * GRID + i;
          this.heights[k] = Math.max(this.heights[k]!, top);
        }
      }
    }
  }

  /** Top of the pile in the column whose minimum corner is (x, z). */
  height(x: number, z: number): number {
    return this.heights[this.index(x, z)]!;
  }

  private index(x: number, z: number): number {
    return ((z + ARENA_HALF) / C) * GRID + (x + ARENA_HALF) / C;
  }

  /** Where a piece dropped over (x, z) comes to rest: its lowest cubes' height. */
  landY(cells: readonly Cell3[], x: number, z: number): number {
    let y = 0;
    for (const [a, b, c] of cells) y = Math.max(y, Math.ceil(this.height(x + a * C, z + c * C) / C) * C - b * C);
    return y;
  }

  place(d: Drop): void {
    for (const [cx, cy, cz] of dropCubes(d, d.landY)) {
      const k = this.index(cx, cz);
      this.heights[k] = Math.max(this.heights[k]!, cy + C);
    }
  }
}

/**
 * Picks the next drop: a random piece, orientation and spot (two in three
 * lying flat) that keeps the pile under DROP_MAX_TOP, or null if none of a
 * few tries fits.
 */
export function pickDrop(
  field: DropField, rand: () => number, id: number, startTick: number,
  { flatShare = 2 / 3, maxTop = DROP_MAX_TOP, avoid }: {
    flatShare?: number; maxTop?: number; avoid?: (cubes: readonly Cell3[]) => boolean;
  } = {},
): Drop | null {
  const flat = DROP_ORIENTATIONS.filter(o => o.cells.every(c => c[1] === 0));
  const standing = DROP_ORIENTATIONS.filter(o => o.cells.some(c => c[1] !== 0));
  for (let attempt = 0; attempt < 24; attempt++) {
    const pool = rand() < flatShare ? flat : standing;
    const o = pool[Math.floor(rand() * pool.length)]!;
    const w = Math.max(...o.cells.map(c => c[0])) + 1, d = Math.max(...o.cells.map(c => c[2])) + 1;
    const h = Math.max(...o.cells.map(c => c[1])) + 1;
    const x = -ARENA_HALF + Math.floor(rand() * (GRID - w + 1)) * C;
    const z = -ARENA_HALF + Math.floor(rand() * (GRID - d + 1)) * C;
    const landY = field.landY(o.cells, x, z);
    if (landY + h * C > maxTop) continue;
    const drop = { id, type: o.type, cells: o.cells, x, z, startTick, landY };
    if (avoid?.(dropCubes(drop, landY))) continue;
    return drop;
  }
  return null;
}

/**
 * Pieces lying around the arena from the start, as if they had landed long
 * ago: `tick` is now, and each one's start is far enough back that every
 * client places it on the ground at once. Low, and clear of the spawn points.
 */
export function scatterDrops(
  field: DropField, rand: () => number, firstId: number, tick: number,
  spawns: readonly { x: number; z: number }[], count = SCATTER_PIECES,
): Drop[] {
  const out: Drop[] = [];
  const nearSpawn = (cubes: readonly Cell3[]) => cubes.some(([x, , z]) => spawns.some(s =>
    Math.hypot(Math.max(x - s.x, 0, s.x - x - C), Math.max(z - s.z, 0, s.z - z - C)) < SCATTER_SPAWN_CLEARANCE));
  const startTick = tick - (DROP_START_Y / C) * DROP_STEP_TICKS;
  for (let i = 0; i < count; i++) {
    const d = pickDrop(field, rand, firstId + out.length, startTick, { flatShare: 0.75, maxTop: SCATTER_MAX_TOP, avoid: nearSpawn });
    if (!d) continue;
    field.place(d);
    out.push(d);
  }
  return out;
}
