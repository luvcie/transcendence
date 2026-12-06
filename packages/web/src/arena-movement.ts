export interface ArenaPlayerState {
  x: number;
  y: number;
  z: number;
  verticalVelocity: number;
}

export const ARENA_EYE_HEIGHT = 1.7;
export const ARENA_PLAYER_SPEED = 7;

const GRAVITY = 20;
const JUMP_SPEED = 8;
const ARENA_LIMIT = 10.8;
const PLAYER_RADIUS = 0.35;
const OBSTACLES = [
  { x: 0, z: 0, halfWidth: 1.6, halfDepth: 0.6 },
  { x: -5, z: 4, halfWidth: 0.6, halfDepth: 1.6 },
  { x: 5, z: -4, halfWidth: 0.6, halfDepth: 1.6 },
];

function isClear(x: number, z: number) {
  return OBSTACLES.every(obstacle =>
    Math.abs(x - obstacle.x) >= obstacle.halfWidth + PLAYER_RADIUS
    || Math.abs(z - obstacle.z) >= obstacle.halfDepth + PLAYER_RADIUS);
}

export function advanceArenaPlayer(
  state: ArenaPlayerState,
  yaw: number,
  keys: ReadonlySet<string>,
  jumpRequested: boolean,
  deltaSeconds: number,
): ArenaPlayerState {
  const delta = Math.min(Math.max(deltaSeconds, 0), 0.05);
  const forward = Number(keys.has("KeyW")) - Number(keys.has("KeyS"));
  const strafe = Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
  const length = Math.hypot(forward, strafe) || 1;
  const distance = ARENA_PLAYER_SPEED * delta / length;
  const nextX = Math.max(-ARENA_LIMIT, Math.min(ARENA_LIMIT,
    state.x + (Math.sin(yaw) * forward + Math.cos(yaw) * strafe) * distance));
  const x = isClear(nextX, state.z) ? nextX : state.x;
  const nextZ = Math.max(-ARENA_LIMIT, Math.min(ARENA_LIMIT,
    state.z + (Math.cos(yaw) * forward - Math.sin(yaw) * strafe) * distance));
  const z = isClear(x, nextZ) ? nextZ : state.z;

  let y = state.y;
  let verticalVelocity = state.verticalVelocity;
  if (jumpRequested && y <= ARENA_EYE_HEIGHT && verticalVelocity <= 0) verticalVelocity = JUMP_SPEED;
  y += verticalVelocity * delta;
  verticalVelocity -= GRAVITY * delta;
  if (y <= ARENA_EYE_HEIGHT) {
    y = ARENA_EYE_HEIGHT;
    verticalVelocity = 0;
  }

  return { x, y, z, verticalVelocity };
}
