import { describe, expect, test } from "bun:test";
import {
  ARENA, ARENA_HALF, ARENA_PIECES, PIECE_SHAPES, PLAYER_HALF_HEIGHT, PLAYER_HALF_WIDTH, rotations, shapeKey,
  SPAWNS, tileRect, WALL_CELLS, type PieceType, BIG_CUBE, GRAVITY, JUMP_SPEED, TERRAIN_CUBE,
} from "../src";

const MIRROR: Record<PieceType, PieceType> = { I: "I", O: "O", T: "T", S: "Z", Z: "S", J: "L", L: "J" };
/** A piece seen from behind is mirrored, so S and Z (and J and L) share a test. */
const shapesOf = (type: PieceType) => new Set([type, MIRROR[type]].flatMap(t => rotations(PIECE_SHAPES[t]).map(shapeKey)));

const overlaps = (a: typeof ARENA[number], b: typeof ARENA[number]) =>
  Math.abs(a.x - b.x) < a.hx + b.hx - 1e-9 && Math.abs(a.y - b.y) < a.hy + b.hy - 1e-9 && Math.abs(a.z - b.z) < a.hz + b.hz - 1e-9;

describe("arena", () => {
  test("every box belongs to a tetromino of four equal cubes in one plane", () => {
    for (const [index, piece] of ARENA_PIECES.entries()) {
      const boxes = ARENA.filter(b => b.piece === index);
      expect(boxes.length).toBe(4);
      for (const b of boxes) {
        expect([b.hx, b.hy, b.hz]).toEqual([piece.cube / 2, piece.cube / 2, piece.cube / 2]);
        expect(b.color).toBe(piece.color);
      }
      // Grid steps between the cubes; one axis must be constant.
      const steps = piece.cells.map(c => c.map(v => Math.round(v / piece.cube)));
      for (const [i, c] of piece.cells.entries()) for (let k = 0; k < 3; k++) expect(c[k]! / piece.cube).toBeCloseTo(steps[i]![k]!, 9);
      const flat = [0, 1, 2].filter(k => new Set(steps.map(s => s[k])).size === 1);
      expect(flat.length).toBeGreaterThanOrEqual(1);
      const [a, b] = [0, 1, 2].filter(k => k !== flat[0]);
      const shape = steps.map(s => [s[a!]!, s[b!]!] as const);
      expect(shapesOf(piece.type).has(shapeKey(shape))).toBe(true);
    }
    expect(ARENA.length).toBe(ARENA_PIECES.length * 4);
  });

  test("no two cubes overlap", () => {
    for (let i = 0; i < ARENA.length; i++) {
      for (let j = i + 1; j < ARENA.length; j++) {
        if (overlaps(ARENA[i]!, ARENA[j]!)) throw new Error(`boxes ${i} and ${j} overlap`);
      }
    }
  });

  test("the floor covers the whole arena, flush at y = 0", () => {
    const floor = ARENA.filter(b => b.kind === "floor");
    const area = floor.reduce((sum, b) => sum + 4 * b.hx * b.hz, 0);
    expect(area).toBe((2 * ARENA_HALF) ** 2);
    for (const b of floor) {
      expect(b.y + b.hy).toBe(0);
      expect(Math.abs(b.x) + b.hx).toBeLessThanOrEqual(ARENA_HALF);
      expect(Math.abs(b.z) + b.hz).toBeLessThanOrEqual(ARENA_HALF);
    }
  });

  test("cover is point-symmetric, so both sides are equal", () => {
    const key = (x: number, y: number, z: number, h: number) => `${x},${y},${z},${h}`;
    const cover = new Set(ARENA.filter(b => b.kind === "cover").map(b => key(b.x, b.y, b.z, b.hx)));
    for (const b of ARENA.filter(b => b.kind === "cover")) expect(cover.has(key(-b.x || 0, b.y, -b.z || 0, b.hx))).toBe(true);
  });

  test("the walls are solid all the way round, WALL_CELLS cubes tall", () => {
    const walls = ARENA.filter(b => b.kind === "wall");
    const cube = 2 * walls[0]!.hx;
    // Around the floor plus the corners, in each of WALL_CELLS rows.
    const ring = (2 * (2 * ARENA_HALF + 2 * cube) + 2 * (2 * ARENA_HALF)) / cube;
    expect(walls.length).toBe(ring * WALL_CELLS);
  });

  test("a single jump gets on top of any cover", () => {
    // Every cover cube is as big as the floor's: one jump (about 2.45 m) clears it, level by level.
    for (const b of ARENA.filter(b => b.kind === "cover")) expect(2 * b.hy).toBe(TERRAIN_CUBE);
    expect(TERRAIN_CUBE).toBe(BIG_CUBE);
    expect(JUMP_SPEED ** 2 / (2 * GRAVITY)).toBeGreaterThan(TERRAIN_CUBE + 0.3);
  });

  test("spawn points are clear of every cube", () => {
    for (const s of SPAWNS) {
      const player = { x: s.x, y: s.y, z: s.z, hx: PLAYER_HALF_WIDTH, hy: PLAYER_HALF_HEIGHT, hz: PLAYER_HALF_WIDTH } as typeof ARENA[number];
      for (const b of ARENA) expect(overlaps(player, b)).toBe(false);
    }
  });

  test("random tilings are deterministic and cover their rectangle", () => {
    expect(tileRect(8, 8, 5)).toEqual(tileRect(8, 8, 5));
    const cells = tileRect(8, 4, 9).flatMap(p => p.cells.map(([a, b]) => `${a},${b}`));
    expect(new Set(cells).size).toBe(32);
  });
});
