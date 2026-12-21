/**
 * The arena is built only from tetrominoes: every solid thing, floor and walls
 * included, is a piece of four equal cubes in one of the seven tetris shapes.
 * Each cube is an axis-aligned box shared by the server physics, the client
 * prediction physics and the renderer, so all three agree exactly.
 *
 * The floor and walls use 2 m cubes. Everything standing on the floor uses
 * 1 m cubes, so a single jump gets you on top of any of it: there are no
 * stairs.
 *
 * The cover is point-symmetric around the origin: every piece on one half has
 * a 180°-rotated twin, so both spawn sides are equal.
 */
export interface ArenaBox {
  /** Centre. */
  readonly x: number; readonly y: number; readonly z: number;
  /** Half extents: always a cube, so hx = hy = hz. */
  readonly hx: number; readonly hy: number; readonly hz: number;
  readonly color: string;
  readonly kind: "floor" | "wall" | "cover";
  /** Index in ARENA_PIECES of the tetromino this cube belongs to. */
  readonly piece: number;
}

export type PieceType = "I" | "O" | "T" | "S" | "Z" | "J" | "L";

export interface ArenaPiece {
  readonly type: PieceType;
  /** Cube edge length in metres. */
  readonly cube: number;
  /** Minimum corner of each of the four cubes. */
  readonly cells: readonly (readonly [number, number, number])[];
  readonly color: string;
  readonly kind: ArenaBox["kind"];
}

export interface SpawnPoint { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number }

export const ARENA_HALF = 20;
/** Edge of the big cubes the floor and walls are made of. */
export const BIG_CUBE = 2;
/** Edge of the cubes cover is made of, the same as the floor's: one jump (about 2.45 m) clears one. */
export const TERRAIN_CUBE = 2;
/** Floor and walls are black; only their cube outlines show. */
export const BLACK = "#0a0a0c";
/** Walls are ten big cubes (20 m) tall: nobody climbs out over the pile. */
export const WALL_CELLS = 20;

export const PIECE_COLORS: Readonly<Record<PieceType, string>> = {
  I: "#2fd5e6", O: "#f2d43a", T: "#a64dff", S: "#3ddc5a", Z: "#ff4d5e", J: "#3a7bd5", L: "#ff9a1f",
};

type Cell2 = readonly [number, number];

/** The seven tetrominoes in a y-up plane. */
export const PIECE_SHAPES: Readonly<Record<PieceType, readonly Cell2[]>> = {
  I: [[0, 0], [1, 0], [2, 0], [3, 0]],
  O: [[0, 0], [1, 0], [0, 1], [1, 1]],
  T: [[0, 0], [1, 0], [2, 0], [1, 1]],
  S: [[0, 0], [1, 0], [1, 1], [2, 1]],
  Z: [[1, 0], [2, 0], [0, 1], [1, 1]],
  J: [[0, 0], [1, 0], [2, 0], [0, 1]],
  L: [[0, 0], [1, 0], [2, 0], [2, 1]],
};

/** Shifts cells so the smallest coordinates are 0, sorted, as a comparable key. */
export function shapeKey(cells: readonly Cell2[]): string {
  const minA = Math.min(...cells.map(c => c[0])), minB = Math.min(...cells.map(c => c[1]));
  return cells.map(([a, b]) => [a - minA, b - minB] as const)
    .sort((p, q) => p[1] - q[1] || p[0] - q[0])
    .map(([a, b]) => `${a},${b}`).join(" ");
}

/** The distinct rotations of a shape (one for O, two for I, S and Z, four for the rest). */
export function rotations(cells: readonly Cell2[]): Cell2[][] {
  const out: Cell2[][] = [];
  const seen = new Set<string>();
  let current = cells.slice();
  for (let i = 0; i < 4; i++) {
    const minA = Math.min(...current.map(c => c[0])), minB = Math.min(...current.map(c => c[1]));
    const normal = current.map(([a, b]) => [a - minA, b - minB] as const);
    const key = shapeKey(normal);
    if (!seen.has(key)) { seen.add(key); out.push(normal); }
    current = current.map(([a, b]) => [-b, a] as const);
  }
  return out;
}

/** A small, fixed pseudo-random sequence, so the server and every client build the same arena. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORIENTATIONS: { type: PieceType; cells: Cell2[] }[] = (Object.keys(PIECE_SHAPES) as PieceType[])
  .flatMap(type => rotations(PIECE_SHAPES[type]).map(cells => ({ type, cells })));

/**
 * Fills a w × h rectangle with tetrominoes, like the bottom of a tetris stack.
 * Each step covers the first empty cell (row by row) with a piece in random
 * order, backtracking out of dead ends.
 */
export function tileRect(w: number, h: number, seed: number): { type: PieceType; cells: Cell2[] }[] {
  if ((w * h) % 4 !== 0) throw new Error(`a ${w}×${h} rectangle can't be tiled with tetrominoes`);
  const rand = random(seed);
  const filled = new Uint8Array(w * h);
  const placed: { type: PieceType; cells: Cell2[] }[] = [];
  let budget = 200_000;
  const fill = (): boolean => {
    const first = filled.indexOf(0);
    if (first < 0) return true;
    if (--budget < 0) throw new Error("tiling took too long");
    const fx = first % w, fy = Math.floor(first / w);
    const order = ORIENTATIONS.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    for (const { type, cells } of order) {
      // The first cell in row order goes on the first empty cell.
      const anchor = cells.reduce((p, q) => (q[1] < p[1] || (q[1] === p[1] && q[0] < p[0]) ? q : p));
      const at = cells.map(([a, b]) => [a - anchor[0] + fx, b - anchor[1] + fy] as const);
      if (!at.every(([a, b]) => a >= 0 && a < w && b >= 0 && b < h && !filled[b * w + a])) continue;
      for (const [a, b] of at) filled[b * w + a] = 1;
      placed.push({ type, cells: at });
      if (fill()) return true;
      placed.pop();
      for (const [a, b] of at) filled[b * w + a] = 0;
    }
    return false;
  };
  if (!fill()) throw new Error(`no tiling for ${w}×${h}`);
  return placed;
}

/**
 * The plane a piece lies in. Cells are [a, b] grid steps: "xz" lies flat
 * (a along x, b along z), "xy" stands facing z, "zy" stands facing x.
 */
type Plane = "xz" | "xy" | "zy";

function piece(
  type: PieceType, cube: number, origin: readonly [number, number, number], plane: Plane,
  cells: readonly Cell2[], color = PIECE_COLORS[type], kind: ArenaBox["kind"] = "cover",
): ArenaPiece {
  const [x, y, z] = origin;
  return {
    type, cube, color, kind,
    cells: cells.map(([a, b]) => plane === "xz" ? [x + a * cube, y, z + b * cube]
      : plane === "xy" ? [x + a * cube, y + b * cube, z]
      : [x, y + b * cube, z + a * cube]),
  };
}

/** Tiles a rectangle of `w × h` cells with tetrominoes, in chunks so the search stays short. */
function tiled(
  cube: number, origin: readonly [number, number, number], plane: Plane, w: number, h: number,
  seed: number, chunk: number, tint: (type: PieceType) => string, kind: ArenaBox["kind"],
): ArenaPiece[] {
  const out: ArenaPiece[] = [];
  for (let a0 = 0; a0 < w; a0 += chunk) {
    for (let b0 = 0; b0 < h; b0 += chunk) {
      const cw = Math.min(chunk, w - a0), ch = Math.min(chunk, h - b0);
      for (const t of tileRect(cw, ch, seed + a0 * 131 + b0 * 7)) {
        out.push(piece(t.type, cube, origin, plane, t.cells.map(([a, b]) => [a + a0, b + b0]), tint(t.type), kind));
      }
    }
  }
  return out;
}

function mirrored(p: ArenaPiece): ArenaPiece {
  return { ...p, cells: p.cells.map(([x, y, z]) => [-x - p.cube, y, -z - p.cube] as const) };
}

function buildPieces(): ArenaPiece[] {
  const H = ARENA_HALF, B = BIG_CUBE, M = TERRAIN_CUBE;
  const cells = (2 * H) / B;
  const black = () => BLACK;

  const fixed: ArenaPiece[] = [
    // The floor: a 24 × 24 field of big cubes, its top at y = 0.
    ...tiled(B, [-H, -B, -H], "xz", cells, cells, 11, 8, black, "floor"),
    // Four walls, ten cubes tall, around the outside of the floor.
    ...tiled(B, [-H - B, 0, H], "xy", cells + 2, WALL_CELLS, 23, 8, black, "wall"),
    ...tiled(B, [-H - B, 0, -H - B], "xy", cells + 2, WALL_CELLS, 37, 8, black, "wall"),
    ...tiled(B, [H, 0, -H], "zy", cells, WALL_CELLS, 41, 8, black, "wall"),
    ...tiled(B, [-H - B, 0, -H], "zy", cells, WALL_CELLS, 53, 8, black, "wall"),
    // The centre: an 8 × 8 m square of four T's, with an O on top. Each level
    // is one jump up.
    piece("T", M, [-2 * M, 0, -2 * M], "xz", [[0, 0], [1, 0], [2, 0], [1, 1]]),
    piece("T", M, [-2 * M, 0, -2 * M], "xz", [[3, 0], [2, 1], [3, 1], [3, 2]]),
    piece("T", M, [-2 * M, 0, -2 * M], "xz", [[0, 1], [0, 2], [0, 3], [1, 2]]),
    piece("T", M, [-2 * M, 0, -2 * M], "xz", [[2, 2], [1, 3], [2, 3], [3, 3]]),
    piece("O", M, [-M, M, -M], "xz", PIECE_SHAPES.O),
  ];

  // Positions in cubes; every piece is one cube high (the step two), so one jump up.
  const at = (i: number, j: number, level = 0) => [i * M, level * M, j * M] as const;
  const half: ArenaPiece[] = [
    piece("L", M, at(-7, -5), "xz", [[0, 0], [1, 0], [2, 0], [2, 1]]),
    piece("T", M, at(-5, -7), "xz", [[0, 0], [1, 0], [2, 0], [1, 1]]),
    piece("S", M, at(-8, -1), "xz", [[0, 1], [1, 1], [1, 0], [2, 0]]),
    piece("Z", M, at(5, -4), "xz", [[0, 0], [1, 0], [1, 1], [2, 1]]),
    piece("J", M, at(7, 1), "xz", [[0, 0], [1, 0], [2, 0], [0, 1]]),
    // I pieces as long, low walls.
    piece("I", M, at(-2, -4), "xz", PIECE_SHAPES.I),
    piece("I", M, at(-9, 2), "xz", [[0, 0], [0, 1], [0, 2], [0, 3]]),
    // A two-level step: an L with an O on top, overhanging one cell.
    piece("L", M, at(2, -7), "xz", [[0, 0], [1, 0], [2, 0], [0, 1]]),
    piece("O", M, at(2, -7, 1), "xz", PIECE_SHAPES.O),
  ];
  return [...fixed, ...half, ...half.map(mirrored)];
}

export const ARENA_PIECES: readonly ArenaPiece[] = buildPieces();

export const ARENA: readonly ArenaBox[] = ARENA_PIECES.flatMap((p, index) => p.cells.map(([x, y, z]) => {
  const h = p.cube / 2;
  return { x: x + h, y: y + h, z: z + h, hx: h, hy: h, hz: h, color: p.color, kind: p.kind, piece: index };
}));

const spawnY = 1.02;
const spawn = (x: number, z: number): SpawnPoint => ({ x, y: spawnY, z, yaw: Math.atan2(-x, -z) });

export const SPAWNS: readonly SpawnPoint[] = [
  spawn(-16, -16), spawn(16, 16),
  spawn(-16, 16), spawn(16, -16),
  spawn(0, -16), spawn(0, 16),
];
