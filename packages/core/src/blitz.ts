import { COLS } from "./board";
import { Game, type PlacementSettlement } from "./game";
import { DEFAULT_HANDLING, FRAME_MS, type Handling } from "./handling";
import { LEAGUE_LOCK } from "./lock-profile";
import type { Spin } from "./rules";

// Rules follow the tetr.io client: gameModes.blitz, OptionsList defaults and constants.scoring.
export const BLITZ_TIME_MS = 120_000;
const LEVEL_SPEED = 0.42;
const LEVEL_G_BASE = 0.65;
const LEVEL_G_SPEED = 0.007;

// Indexed by cleared lines, zero lines included.
const CLEAR_SCORE: Record<Spin, readonly number[]> = {
  none: [0, 100, 300, 500, 800],
  mini: [100, 200, 400, 800, 1600],
  full: [400, 800, 1200, 1600, 2600],
};
const BACK_TO_BACK_MULTIPLIER = 1.5;
const COMBO_SCORE = 50;
const ALL_CLEAR_SCORE = 3500;

export interface BlitzHudState {
  readonly score: number;
  readonly level: number;
  readonly remainingMs: number;
}

export interface BlitzResult {
  readonly score: number;
  readonly level: number;
  readonly tSpins: number;
  readonly maxCombo: number;
  readonly maxB2b: number;
  readonly allClears: number;
}

/** Lines needed to leave a level. */
export function blitzLevelLines(level: number): number {
  return Math.ceil(level * LEVEL_SPEED * 5);
}

/** Milliseconds per row at a level. */
export function blitzGravityMs(level: number): number {
  const g = Math.min(Number.MAX_SAFE_INTEGER - 1,
    1 / 60 / Math.pow(Math.max(1e-9, LEVEL_G_BASE - (level - 1) * LEVEL_G_SPEED), level - 1));
  return FRAME_MS / g;
}

/** Score for one locked piece before the level multiplier, without the all clear bonus. */
export function blitzClearScore(lines: number, spin: Spin, b2b: boolean, combo: number): number {
  let points = CLEAR_SCORE[spin][lines] ?? 0;
  if (b2b) points *= BACK_TO_BACK_MULTIPLIER;
  if (combo > 1) points += COMBO_SCORE * (combo - 1);
  return points;
}

/** Blitz scoring and levelling paired with a core Game. Time is owned by the controller. */
export class BlitzEngine {
  readonly game: Game;
  private clearScore = 0;
  private level = 1;
  private levelLines = 0;
  private tSpins = 0;
  private topCombo = 0;
  private topBtb = 0;
  private allClears = 0;

  constructor(seed: number, handling: Handling = DEFAULT_HANDLING) {
    this.game = new Game(seed, blitzGravityMs(1), 5, handling, 0,
      placement => this.settle(placement), LEAGUE_LOCK, COLS, { blitz: true });
  }

  get score(): number { return this.clearScore + this.game.dropScore; }

  hud(elapsedMs: number): BlitzHudState {
    return { score: this.score, level: this.level, remainingMs: Math.max(0, BLITZ_TIME_MS - elapsedMs) };
  }

  result(): BlitzResult {
    return Object.freeze({
      score: this.score, level: this.level, tSpins: this.tSpins,
      maxCombo: this.topCombo, maxB2b: this.topBtb, allClears: this.allClears,
    });
  }

  /** Gravity can only change outside a lock, so the controller calls this after a lock. */
  syncGravity(): void {
    const gravityMs = blitzGravityMs(this.level);
    if (this.game.gravity !== gravityMs && !this.game.topOut) this.game.setGravity(gravityMs);
  }

  private settle({ result }: PlacementSettlement): number[] {
    const lines = result.rows.length;
    const { spin, stats } = result;
    // the level goes up before the clear is scored
    this.levelLines += lines;
    while (this.levelLines >= blitzLevelLines(this.level)) {
      this.levelLines -= blitzLevelLines(this.level);
      this.level++;
    }
    this.topCombo = Math.max(this.topCombo, stats.combo);
    this.topBtb = Math.max(this.topBtb, stats.b2b);
    if (spin !== "none") this.tSpins++;
    this.clearScore += blitzClearScore(lines, spin, lines > 0 && stats.b2b > 0, stats.combo + 1) * this.level;
    if (result.allClear) {
      this.clearScore += ALL_CLEAR_SCORE * this.level;
      this.allClears++;
    }
    return [];
  }
}
