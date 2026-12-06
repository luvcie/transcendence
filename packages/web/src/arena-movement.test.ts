import { expect, test } from "bun:test";
import {
  advanceArenaPlayer,
  ARENA_EYE_HEIGHT,
  ARENA_PLAYER_SPEED,
  type ArenaPlayerState,
} from "./arena-movement";

const standing: ArenaPlayerState = { x: 0, y: ARENA_EYE_HEIGHT, z: -3, verticalVelocity: 0 };

test("moves forward relative to the camera heading", () => {
  const moved = advanceArenaPlayer(standing, 0, new Set(["KeyW"]), false, 0.05);
  expect(moved.x).toBeCloseTo(0);
  expect(moved.z - standing.z).toBeCloseTo(ARENA_PLAYER_SPEED * 0.05);
});

test("normalizes diagonal movement", () => {
  const forward = advanceArenaPlayer(standing, 0, new Set(["KeyW"]), false, 0.05);
  const diagonal = advanceArenaPlayer(standing, 0, new Set(["KeyW", "KeyD"]), false, 0.05);
  expect(Math.hypot(diagonal.x - standing.x, diagonal.z - standing.z))
    .toBeCloseTo(forward.z - standing.z);
});

test("jumps, lands, and stays inside the arena bounds", () => {
  const jumping = advanceArenaPlayer(standing, 0, new Set(), true, 0.05);
  expect(jumping.y).toBeGreaterThan(ARENA_EYE_HEIGHT);

  let landed = jumping;
  for (let i = 0; i < 80; i++) landed = advanceArenaPlayer(landed, 0, new Set(), false, 0.05);
  expect(landed.y).toBe(ARENA_EYE_HEIGHT);
  expect(landed.verticalVelocity).toBe(0);

  const bounded = advanceArenaPlayer({ ...standing, x: 10.7 }, Math.PI / 2, new Set(["KeyW"]), false, 0.05);
  expect(bounded.x).toBeLessThanOrEqual(10.8);
});

test("does not allow walking through the arena cover", () => {
  const moved = advanceArenaPlayer({ ...standing, z: -1 }, 0, new Set(["KeyW"]), false, 0.05);
  expect(moved.z).toBe(-1);
});
