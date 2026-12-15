import type RapierModule from "@dimforge/rapier3d-compat";
import type { Collider, World } from "@dimforge/rapier3d-compat";
import { ARENA, type ArenaBox } from "./arena";
import { CELL, HEAD_OFFSET, PLAYER_HALF_HEIGHT, PLAYER_HALF_WIDTH } from "./constants";

export type Rapier = typeof RapierModule;

let loading: Promise<Rapier> | undefined;
/** Loads and initialises Rapier's WebAssembly once per process or page. */
export function loadRapier(): Promise<Rapier> {
  loading ??= import("@dimforge/rapier3d-compat").then(async mod => {
    const rapier = ((mod as { default?: Rapier }).default ?? mod) as Rapier;
    await rapier.init();
    return rapier;
  });
  return loading;
}

// Interaction groups: high 16 bits are membership, low 16 bits the filter.
const STATIC = (0x0001 << 16) | 0xffff;
const HITBOX = (0x0004 << 16) | 0x0000;
/** Queries that only see the arena geometry. */
const STATIC_ONLY = (0xffff << 16) | 0x0001;

/** Highest ledge the player walks up without jumping. */
export const STEP_HEIGHT = 0.55;
/** How far the player sticks to the ground when walking down a step. */
const SNAP_DOWN = 0.3;
/**
 * Positions are snapped to a 1/512 m grid after every tick, which can leave the
 * player up to 1 mm inside a face. A box overlapped sideways by no more than
 * SKIN is only being touched, so it doesn't block movement along that face.
 */
const SKIN = 0.002;
/**
 * A box the player is up to this far inside along the moving axis still blocks
 * them. It must be well above SKIN plus the snapping error: a box ignored as
 * touched and then snapped a little deeper must never count as already passed,
 * or the player walks through it.
 */
const TOL = 0.02;
const HALF = [PLAYER_HALF_WIDTH, PLAYER_HALF_HEIGHT, PLAYER_HALF_WIDTH] as const;

export interface MoveResult {
  x: number; y: number; z: number;
  grounded: boolean;
  hitCeiling: boolean;
}

/** A player's hit volume: the bottom three cubes are the body, the top cube the head. */
export interface Hitbox {
  readonly body: Collider;
  readonly head: Collider;
  place(x: number, y: number, z: number): void;
}

type Vec3 = [number, number, number];
const boxMin = (b: ArenaBox, a: number) => (a === 0 ? b.x - b.hx : a === 1 ? b.y - b.hy : b.z - b.hz);
const boxMax = (b: ArenaBox, a: number) => (a === 0 ? b.x + b.hx : a === 1 ? b.y + b.hy : b.z + b.hz);

/**
 * The arena as a Rapier world. The same code runs on the server, which is
 * authoritative, and in the browser for prediction. A player moved by
 * identical inputs from an identical state ends up in the identical place.
 *
 * Rapier's broad phase finds the boxes near a moving player and does every
 * hitscan raycast. The move-and-slide itself is a small axis-by-axis sweep
 * against those boxes. The arena is all axis-aligned boxes and so is the
 * player, so this is exact, never tunnels, and handles stairs reliably.
 *
 * Players never collide with each other. Only the static arena blocks
 * movement, so a client's prediction doesn't depend on where it thinks the
 * opponent is, which would be a constant source of corrections.
 */
export class ArenaPhysics {
  readonly world: World;
  private readonly boxes = new Map<number, ArenaBox>();
  private readonly near: ArenaBox[] = [];
  private readonly ray: InstanceType<Rapier["Ray"]>;
  private readonly result: MoveResult = { x: 0, y: 0, z: 0, grounded: false, hitCeiling: false };

  constructor(private readonly rapier: Rapier) {
    this.world = new rapier.World({ x: 0, y: 0, z: 0 });
    for (const b of ARENA) {
      const collider = this.world.createCollider(rapier.ColliderDesc.cuboid(b.hx, b.hy, b.hz)
        .setTranslation(b.x, b.y, b.z).setCollisionGroups(STATIC));
      this.boxes.set(collider.handle, b);
    }
    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    // One step builds the broad phase so scene queries see the static colliders.
    this.world.step();
  }

  createHitbox(): Hitbox {
    const body = this.world.createCollider(this.rapier.ColliderDesc
      .cuboid(PLAYER_HALF_WIDTH, (PLAYER_HALF_HEIGHT + HEAD_OFFSET) / 2, PLAYER_HALF_WIDTH)
      .setCollisionGroups(HITBOX));
    const head = this.world.createCollider(this.rapier.ColliderDesc
      .cuboid(PLAYER_HALF_WIDTH, CELL / 2, PLAYER_HALF_WIDTH)
      .setCollisionGroups(HITBOX));
    const bodyCentre = (HEAD_OFFSET - PLAYER_HALF_HEIGHT) / 2;
    return {
      body, head,
      place(x, y, z) {
        body.setTranslation({ x, y: y + bodyCentre, z });
        head.setTranslation({ x, y: y + HEAD_OFFSET + CELL / 2, z });
      },
    };
  }

  removeHitbox(hitbox: Hitbox): void {
    this.world.removeCollider(hitbox.body, false);
    this.world.removeCollider(hitbox.head, false);
  }

  /** Collects the arena boxes that a move of (dx, dy, dz) from p could touch. */
  private gather(p: Vec3, dx: number, dy: number, dz: number): ArenaBox[] {
    const near = this.near;
    near.length = 0;
    const margin = STEP_HEIGHT + SNAP_DOWN + TOL;
    this.world.collidersWithAabbIntersectingAabb(
      { x: p[0] + dx / 2, y: p[1] + dy / 2, z: p[2] + dz / 2 },
      { x: HALF[0] + Math.abs(dx) / 2 + margin, y: HALF[1] + Math.abs(dy) / 2 + margin, z: HALF[2] + Math.abs(dz) / 2 + margin },
      collider => {
        const box = this.boxes.get(collider.handle);
        if (box) near.push(box);
        return true;
      },
    );
    // Rapier reports in broad-phase order; sort so results never depend on it.
    near.sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z);
    return near;
  }

  /** How much of `delta` along `axis` the player at p can travel before touching a box. */
  private static sweep(boxes: readonly ArenaBox[], p: Vec3, axis: number, delta: number): number {
    if (delta === 0) return 0;
    let allowed = delta;
    const o1 = (axis + 1) % 3, o2 = (axis + 2) % 3;
    for (const b of boxes) {
      if (!(p[o1] + HALF[o1] > boxMin(b, o1) + SKIN && p[o1] - HALF[o1] < boxMax(b, o1) - SKIN)) continue;
      if (!(p[o2] + HALF[o2] > boxMin(b, o2) + SKIN && p[o2] - HALF[o2] < boxMax(b, o2) - SKIN)) continue;
      if (delta > 0) {
        const gap = boxMin(b, axis) - (p[axis] + HALF[axis]);
        if (gap >= -TOL) allowed = Math.min(allowed, Math.max(0, gap));
      } else {
        const gap = boxMax(b, axis) - (p[axis] - HALF[axis]);
        if (gap <= TOL) allowed = Math.max(allowed, Math.min(0, gap));
      }
    }
    return allowed;
  }

  /**
   * Moves a player-sized box from (x, y, z) by up to (dx, dy, dz): vertical
   * first, then horizontal with a step-up when something low blocks the way,
   * then a snap down so walking off a step doesn't launch the player.
   */
  move(x: number, y: number, z: number, dx: number, dy: number, dz: number, wasGrounded: boolean): MoveResult {
    const boxes = this.gather([x, y, z], dx, dy, dz);
    const sweep = ArenaPhysics.sweep;
    const p: Vec3 = [x, y, z];
    const ay = sweep(boxes, p, 1, dy);
    p[1] += ay;
    let grounded = dy < 0 && ay > dy + 1e-9;
    const hitCeiling = dy > 0 && ay < dy - 1e-9;

    const start: Vec3 = [p[0], p[1], p[2]];
    const ax = sweep(boxes, p, 0, dx);
    p[0] += ax;
    const az = sweep(boxes, p, 2, dz);
    p[2] += az;

    if ((ax !== dx || az !== dz) && (grounded || wasGrounded) && dy <= 0) {
      const q: Vec3 = [start[0], start[1], start[2]];
      const up = sweep(boxes, q, 1, STEP_HEIGHT);
      q[1] += up;
      q[0] += sweep(boxes, q, 0, dx);
      q[2] += sweep(boxes, q, 2, dz);
      const down = sweep(boxes, q, 1, -(up + SNAP_DOWN));
      q[1] += down;
      const landed = down > -(up + SNAP_DOWN) + 1e-9;
      const progress = (q[0] - start[0]) ** 2 + (q[2] - start[2]) ** 2;
      if (landed && progress > ax * ax + az * az + 1e-9) {
        p[0] = q[0]; p[1] = q[1]; p[2] = q[2];
        grounded = true;
      }
    }

    if (!grounded && wasGrounded && dy <= 0) {
      const down = sweep(boxes, p, 1, -SNAP_DOWN);
      if (down > -SNAP_DOWN + 1e-9) { p[1] += down; grounded = true; }
    }

    const r = this.result;
    r.x = p[0]; r.y = p[1]; r.z = p[2];
    r.grounded = grounded;
    r.hitCeiling = hitCeiling;
    return r;
  }

  /** Distance along a unit ray to the arena, or maxDistance if nothing is hit. */
  rayToWorld(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance: number): number {
    this.ray.origin = { x: ox, y: oy, z: oz };
    this.ray.dir = { x: dx, y: dy, z: dz };
    const hit = this.world.castRay(this.ray, maxDistance, true, undefined, STATIC_ONLY);
    return hit ? hit.timeOfImpact : maxDistance;
  }

  /** Distance along a unit ray to one collider, or -1. */
  rayToCollider(collider: Collider, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance: number): number {
    this.ray.origin = { x: ox, y: oy, z: oz };
    this.ray.dir = { x: dx, y: dy, z: dz };
    return collider.castRay(this.ray, maxDistance, true);
  }

  free(): void {
    this.world.free();
  }
}
