/** Fixed simulation rate shared by the server and client prediction. */
export const TICK_RATE = 60;
export const TICK_MS = 1000 / TICK_RATE;
export const DT = 1 / TICK_RATE;

/** The server sends a snapshot every SNAPSHOT_EVERY ticks (30 Hz). */
export const SNAPSHOT_EVERY = 2;

/** Lag compensation never rewinds further than this (250 ms). */
export const MAX_REWIND_TICKS = 15;
/** Ring buffer length for lag compensation history; must exceed MAX_REWIND_TICKS. */
export const HISTORY_TICKS = 64;

/** Inputs a client may bank before the server drops them (absorbs jitter, caps speed hacks). */
export const MAX_INPUT_TOKENS = 8;
export const MAX_QUEUED_INPUTS = 32;
/**
 * A player who sends no input for this long (hidden tab, stalled network) is
 * simulated anyway with an idle input, so their tetris board keeps falling.
 */
export const STARVE_TICKS = TICK_RATE / 2;

/** The player is an upright I tetromino: four 0.5 m cubes stacked, 2 m tall. */
export const CELL = 0.5;
export const PLAYER_HALF_WIDTH = CELL / 2;
export const PLAYER_HALF_HEIGHT = CELL * 2;
/** Eye height above the collider centre: middle of the top cube. */
export const EYE_OFFSET = CELL * 1.5;
/** Anything above this offset from the centre is the head cube. */
export const HEAD_OFFSET = CELL;

export const MOVE_SPEED = 7.5;
export const GROUND_ACCEL = 70;
export const AIR_ACCEL = 18;
export const GRAVITY = 30;
/** Peaks about 2.45 m up: enough to get onto one 2 m terrain cube. */
export const JUMP_SPEED = 12.1;
export const MAX_FALL_SPEED = 40;
/** Holding Shift runs at this times MOVE_SPEED. */
export const SPRINT_FACTOR = 2;
/**
 * Pressing jump in the air against a wall kicks off it: this fast up, and at
 * least this fast away from the wall. Not off the same side twice in a row
 * before landing, so a wall can't be climbed.
 */
export const WALL_JUMP_SPEED = 10.5;
export const WALL_KICK_SPEED = 9;
/** How close a wall must be, in metres, to kick off it. */
export const WALL_REACH = 0.3;
/** Falling below this (out through a gap in the walls) kills: about a second after leaving the floor. */
export const KILL_Y = -12;

/** Damage is counted in small integers: a J-Gun body shot takes 1 of 10. */
export const MAX_HP = 10;
export const FRAG_LIMIT = 10;
/** A killed player waits 5 s before coming back. */
export const RESPAWN_TICKS = 5 * TICK_RATE;
export const COUNTDOWN_TICKS = 3 * TICK_RATE;
export const SPAWN_PROTECTION_TICKS = TICK_RATE;

export const MAX_PITCH = Math.PI / 2 - 0.01;

/** Input buttons, packed in a bitmask. */
export const Button = {
  Forward: 1,
  Back: 2,
  Left: 4,
  Right: 8,
  Jump: 16,
  Fire: 32,
  Reload: 64,
  Sprint: 128,
} as const;
