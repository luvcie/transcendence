/**
 * The arena is a list of axis-aligned boxes shared by the server physics, the
 * client prediction physics and the renderer, so all three agree exactly.
 *
 * It is point-symmetric around the origin: every piece of cover on one half has
 * a 180°-rotated twin, so both spawn sides are equal.
 */
export interface ArenaBox {
  /** Centre. */
  readonly x: number; readonly y: number; readonly z: number;
  /** Half extents. */
  readonly hx: number; readonly hy: number; readonly hz: number;
  readonly color: string;
  /** Floor and walls get the grid texture; cover is flat coloured. */
  readonly kind: "floor" | "wall" | "cover";
}

export interface SpawnPoint { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number }

export const ARENA_HALF = 24;
const WALL_HEIGHT = 7;
const BLOCK = 2;

function box(x: number, y: number, z: number, hx: number, hy: number, hz: number, color: string, kind: ArenaBox["kind"] = "cover"): ArenaBox {
  return { x, y, z, hx, hy, hz, color, kind };
}

/** A tetromino of BLOCK-sized cubes lying on the floor; cells are [x, z] grid offsets. */
function tetromino(originX: number, originZ: number, cells: readonly (readonly [number, number])[], height: number, color: string): ArenaBox[] {
  return cells.map(([cx, cz]) => box(
    originX + cx * BLOCK + BLOCK / 2, height / 2, originZ + cz * BLOCK + BLOCK / 2,
    BLOCK / 2, height / 2, BLOCK / 2, color,
  ));
}

function rotated(b: ArenaBox): ArenaBox {
  return { ...b, x: -b.x, z: -b.z };
}

function buildArena(): ArenaBox[] {
  const H = ARENA_HALF;
  const boxes: ArenaBox[] = [
    box(0, -0.5, 0, H, 0.5, H, "#24262d", "floor"),
    box(H + 0.5, WALL_HEIGHT / 2, 0, 0.5, WALL_HEIGHT / 2, H + 1, "#30333d", "wall"),
    box(-H - 0.5, WALL_HEIGHT / 2, 0, 0.5, WALL_HEIGHT / 2, H + 1, "#30333d", "wall"),
    box(0, WALL_HEIGHT / 2, H + 0.5, H, WALL_HEIGHT / 2, 0.5, "#30333d", "wall"),
    box(0, WALL_HEIGHT / 2, -H - 0.5, H, WALL_HEIGHT / 2, 0.5, "#30333d", "wall"),
    // Central O-block platform, 2 m high.
    box(0, 1, 0, 3, 1, 3, "#f2d43a"),
  ];

  const half: ArenaBox[] = [
    // Stairs up to the platform, 0.5 m per step.
    ...[1, 2, 3].map(i => box(3 + (3 - i) + 0.5, (i * 0.5) / 2, 0, 0.5, (i * 0.5) / 2, 1.5, "#c9ae2c")),
    // Tall tetromino cover.
    ...tetromino(-18, -12, [[0, 0], [1, 0], [2, 0], [2, 1]], 2.6, "#ff9a1f"),   // L
    ...tetromino(4, -18, [[0, 0], [1, 0], [2, 0], [1, 1]], 2.6, "#a64dff"),     // T
    ...tetromino(-12, -6, [[0, 1], [1, 1], [1, 0], [2, 0]], 2.6, "#3ddc5a"),    // S
    ...tetromino(10, -8, [[0, 0], [1, 0], [1, 1], [2, 1]], 2.6, "#ff4d5e"),     // Z
    // Waist-high walls: cover when standing still, a jump clears them.
    box(-4, 0.55, -12, 3, 0.55, 0.3, "#3a7bd5"),
    box(-17, 0.55, 4, 0.3, 0.55, 3, "#3a7bd5"),
    // A raised ledge with two steps, overlooking a corner.
    box(14, 0.75, -18, 3, 0.75, 2, "#4b4f5c"),
    box(14, 0.5, -15.5, 3, 0.5, 0.5, "#565a69"),
    box(14, 0.25, -14.5, 3, 0.25, 0.5, "#5b6070"),
  ];
  boxes.push(...half, ...half.map(rotated));
  return boxes;
}

export const ARENA: readonly ArenaBox[] = buildArena();

const spawnY = 1.02;
const spawn = (x: number, z: number): SpawnPoint => ({ x, y: spawnY, z, yaw: Math.atan2(-x, -z) });

export const SPAWNS: readonly SpawnPoint[] = [
  spawn(-20, -20), spawn(20, 20),
  spawn(-20, 20), spawn(20, -20),
  spawn(0, -20), spawn(0, 20),
];
