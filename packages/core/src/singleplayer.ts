import { DEFAULT_HANDLING, type Handling } from "./handling";
import { Game, Input, type InputId } from "./game";
import { finesseAccuracy, type FinesseStats } from "./finesse";
import { BLITZ_TIME_MS, BlitzEngine, type BlitzHudState, type BlitzResult } from "./blitz";
import { MarathonPlusEngine, type MarathonHudState, type MarathonReplayState, type MarathonResult } from "./marathon-plus";
import type { ClearStats } from "./rules";

export const SINGLEPLAYER_MODES = {
  marathon: { name: "Marathon+", pausable: true, undo: false, target: null, firstInput: true, width: 10, readyMs: 0, unlimitedHold: false },
  zen: { name: "Zen", pausable: true, undo: true, target: null, firstInput: false, width: null, readyMs: 250, unlimitedHold: true },
  sprint: { name: "Sprint 40L", pausable: false, undo: false, target: 40, firstInput: true, width: 10, readyMs: 0, unlimitedHold: false },
  blitz: { name: "Blitz", pausable: false, undo: false, target: null, firstInput: true, width: 10, readyMs: 0, unlimitedHold: false },
} as const;
export type SingleplayerMode = keyof typeof SINGLEPLAYER_MODES;

export interface SprintResult {
  readonly outcome: "complete" | "failed";
  readonly elapsedMs: number;
  readonly stats: Readonly<ClearStats>;
  readonly finesse: Readonly<FinesseStats>;
  readonly marathon?: MarathonResult;
  readonly blitz?: BlitzResult;
}

/** Exact deterministic controller state used by replay verification. */
export interface SingleplayerReplayState {
  readonly mode: SingleplayerMode;
  readonly seed: number;
  readonly handling: Handling;
  readonly lastWall: number;
  readonly anchorWall: number;
  readonly anchorElapsed: number;
  readonly elapsed: number;
  readonly running: boolean;
  readonly paused: boolean;
  readonly result: SprintResult | null;
  readonly undoCount: number;
}

const isRelease = (input: InputId) => input === Input.LeftUp || input === Input.RightUp || input === Input.SoftDropUp;

/** Owns one local attempt; all core timestamps are pause-free attempt-relative milliseconds. */
export class Singleplayer {
  private current: Game;
  private previousZen: Game | null = null;
  private marathonEngine: MarathonPlusEngine | null = null;
  private blitzEngine: BlitzEngine | null = null;
  private lastWall: number;
  private anchorWall: number;
  private anchorElapsed = 0;
  private elapsed = 0;
  private running: boolean;
  private seed: number;
  private handling: Handling;
  result: SprintResult | null = null;
  paused = false;

  constructor(readonly mode: SingleplayerMode, seed: number, now: number,
    handling: Handling = DEFAULT_HANDLING, zenWidth = 10) {
    this.seed = seed;
    this.handling = { ...handling };
    this.lastWall = this.anchorWall = now;
    this.running = !SINGLEPLAYER_MODES[mode].firstInput;
    this.current = this.createGame(SINGLEPLAYER_MODES[mode].width ?? zenWidth);
  }

  get game(): Game { return this.current; }
  get marathon(): MarathonHudState | null { return this.marathonEngine?.hud() ?? null; }
  get blitz(): BlitzHudState | null { return this.blitzEngine?.hud(this.elapsedMs) ?? null; }
  get elapsedMs(): number { return this.result?.elapsedMs ?? this.elapsed; }
  get started(): boolean { return this.running; }
  get undoCount(): number { return this.game.undoCount || this.previousZen?.undoCount || 0; }
  get active(): boolean { return !this.result && this.started; }

  marathonReplayState(): MarathonReplayState | null {
    return this.marathonEngine?.replayState() ?? null;
  }

  replayState(): SingleplayerReplayState {
    const result = this.result;
    return {
      mode: this.mode,
      seed: this.seed,
      handling: { ...this.handling },
      lastWall: this.lastWall,
      anchorWall: this.anchorWall,
      anchorElapsed: this.anchorElapsed,
      elapsed: this.elapsed,
      running: this.running,
      paused: this.paused,
      result: result === null ? null : {
        outcome: result.outcome,
        elapsedMs: result.elapsedMs,
        stats: { ...result.stats },
        finesse: { ...result.finesse },
        ...(result.marathon ? { marathon: result.marathon } : {}),
        ...(result.blitz ? { blitz: result.blitz } : {}),
      },
      undoCount: this.undoCount,
    };
  }

  private createGame(width: number): Game {
    if (this.mode === "marathon") {
      this.marathonEngine = new MarathonPlusEngine(this.seed, this.handling);
      this.marathonEngine.game.tick(this.elapsed);
      return this.marathonEngine.game;
    }
    this.marathonEngine = null;
    if (this.mode === "blitz") {
      this.blitzEngine = new BlitzEngine(this.seed, this.handling);
      this.blitzEngine.game.tick(this.elapsed);
      return this.blitzEngine.game;
    }
    const { readyMs, undo, unlimitedHold } = SINGLEPLAYER_MODES[this.mode];
    const game = new Game(this.seed, 500, 5, this.handling, readyMs, null, undefined, width, { unlimitedHold });
    game.setZen(undo);
    game.tick(this.elapsed);
    return game;
  }

  private advanceClock(now: number): number {
    if (!Number.isFinite(now) || now < this.lastWall) throw new RangeError("Local time must be finite and monotonic");
    const target = this.running && !this.paused && !this.result
      ? this.anchorElapsed + (now - this.anchorWall) : this.elapsed;
    this.lastWall = now;
    return target;
  }

  tick(now: number): void {
    const target = this.advanceClock(now);
    if (this.paused || this.result || !this.running) return;
    // blitz plays everything due at the limit, then ends
    const until = this.blitzEngine ? Math.min(target, BLITZ_TIME_MS) : target;
    // Inspect each canonical deadline so a coarse render tick cannot play beyond a terminal lock or frame event.
    for (;;) {
      const gameNext = this.game.nextStepAt;
      const marathonNext = this.marathonEngine?.nextFrameAtMs ?? Infinity;
      const at = Math.min(gameNext, marathonNext);
      if (at > until || !Number.isFinite(at)) break;
      this.game.tick(at);
      if (marathonNext <= gameNext) this.marathonEngine!.stepFrame(at);
      if (this.inspect(at)) return;
    }
    this.game.tick(until);
    this.elapsed = until;
    if (this.inspect(until) || until < BLITZ_TIME_MS || !this.blitzEngine) return;
    this.result = Object.freeze({ outcome: "complete", elapsedMs: until, stats: Object.freeze({ ...this.game.stats }),
      finesse: Object.freeze({ ...this.game.finesse }), blitz: this.blitzEngine.result() });
  }

  apply(input: InputId, now: number): void {
    this.tick(now);
    if (this.paused || this.result || this.game.starting) return;
    if (!this.running) {
      if (isRelease(input)) return;
      this.running = true;
      this.anchorWall = now;
      this.anchorElapsed = this.elapsed;
    }
    this.game.apply(input, this.elapsed);
    this.inspect(this.elapsed);
  }

  private inspect(at: number): boolean {
    const events = this.game.drainEvents();
    if (events.some(event => event.type === "lock")) {
      this.previousZen = null;
      this.blitzEngine?.syncGravity();
    }
    const target = SINGLEPLAYER_MODES[this.mode].target;
    const winning = target === null ? undefined : events.find(event => event.type === "lock" && event.stats.lines >= target);
    if (winning || this.game.topOut) {
      this.elapsed = winning?.atMs ?? at;
      if (this.mode === "marathon") {
        this.result = Object.freeze({
          outcome: "failed",
          elapsedMs: this.elapsed,
          stats: Object.freeze({ ...this.game.stats }),
          finesse: Object.freeze({ ...this.game.finesse }),
          marathon: this.marathonEngine!.buildResult(this.elapsed),
        });
        return true;
      }
      if (target !== null || this.blitzEngine) {
        this.result = Object.freeze({ outcome: winning ? "complete" : "failed", elapsedMs: this.elapsed,
          stats: Object.freeze({ ...this.game.stats }), finesse: Object.freeze({ ...this.game.finesse }),
          ...(this.blitzEngine ? { blitz: this.blitzEngine.result() } : {}) });
        return true;
      }
      // Keep the topped-out board's history until the new board has its own placement to undo.
      this.previousZen = this.game;
      this.seed = (this.seed + 0x9e3779b9) >>> 0;
      this.current = this.createGame(this.game.width);
      this.anchorElapsed = this.elapsed;
      this.anchorWall = this.lastWall;
      return true;
    }
    return false;
  }

  setPaused(paused: boolean, now: number): void {
    this.tick(now);
    if (!SINGLEPLAYER_MODES[this.mode].pausable) return;
    if (this.result || paused === this.paused) return;
    this.paused = paused;
    this.anchorElapsed = this.elapsed;
    this.anchorWall = now;
    this.game.setPaused(paused, this.elapsed);
  }

  setHandling(handling: Handling, now: number): void {
    this.tick(now);
    this.handling = { ...handling };
    if (!this.result) this.game.setHandling(handling);
  }

  undo(now: number): boolean {
    if (!SINGLEPLAYER_MODES[this.mode].undo || this.paused || this.result) return false;
    this.tick(now);
    const game = this.game.undoCount ? this.game : this.previousZen ?? this.game;
    if (game !== this.current) game.setHandling(this.handling);
    if (!game.undo(this.elapsed)) return false;
    this.current = game;
    this.previousZen = null;
    this.game.drainEvents();
    return true;
  }
}

export function formatTime(ms: number): string {
  const total = Math.floor(ms + 1e-7);
  return `${Math.floor(total / 60000)}:${String(Math.floor(total / 1000) % 60).padStart(2, "0")}.${String(total % 1000).padStart(3, "0")}`;
}

export function finesseSummary(finesse: Readonly<FinesseStats>): string {
  const accuracy = finesseAccuracy(finesse);
  if (accuracy === null) return "N/A";
  return `${accuracy.toFixed(1)}% (${finesse.faults} ${finesse.faults === 1 ? "fault" : "faults"})`;
}
