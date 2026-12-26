import {
  LEAGUE_LOCK,
  PRACTICE_LOCK,
  Singleplayer,
  blitzGravityMs,
  type BlitzHudState,
  type GameState,
  type SingleplayerReplayState,
  type SprintResult,
} from "@42tris/core";
import {
  MAX_SOLO_DURATION_MS,
  validateSoloInitial,
  validateSoloRecord,
  type SoloInitial,
  type SoloRecord,
} from "./solo-driver";

export const SPRINT_WIDTH = 10;
export const SPRINT_GRAVITY_MS = 500;
export const SPRINT_PREVIEW_COUNT = 5;
export const SPRINT_READY_MS = 0;
export const SPRINT_TARGET = 40;

/** Singleplayer modes recorded through the Sprint recorder: no pause, one attempt clock. */
export type TimedMode = "sprint" | "blitz";

/** Fixed initial settings of a timed mode; only seed and handling vary. */
export function timedInitial(mode: TimedMode, seed: number, handling: SoloInitial["handling"]): SoloInitial {
  return {
    seed,
    gravityMs: mode === "blitz" ? blitzGravityMs(1) : SPRINT_GRAVITY_MS,
    previewCount: SPRINT_PREVIEW_COUNT,
    handling: { ...handling },
    readyMs: SPRINT_READY_MS,
    lockProfile: mode === "blitz" ? LEAGUE_LOCK : PRACTICE_LOCK,
    width: SPRINT_WIDTH,
    zen: false,
  };
}

export function validateSprintInitial(value: unknown, mode: TimedMode = "sprint"): asserts value is SoloInitial {
  validateSoloInitial(value);
  const expected = timedInitial(mode, value.seed, value.handling);
  if (value.width !== expected.width) throw new RangeError("Sprint requires ten columns");
  if (value.gravityMs !== expected.gravityMs) throw new RangeError("Invalid Sprint gravity");
  if (value.previewCount !== expected.previewCount) throw new RangeError("Invalid Sprint preview count");
  if (value.readyMs !== expected.readyMs) throw new RangeError("Invalid Sprint opening delay");
  if (value.lockProfile !== expected.lockProfile) throw new RangeError("Invalid Sprint lock profile");
}

/**
 * Reconstructs the live Sprint controller rather than approximating its rules.
 * Record timestamps are controller observations, so the first gameplay press starts
 * the attempt clock and every later timestamp maps through the same pause-free timeline.
 */
export class SprintDriver {
  private readonly initial: SoloInitial;
  private controller: Singleplayer | null = null;
  private start: number | null = null;
  private lastAt = -1;
  private cursor = 0;
  private terminal = false;

  constructor(initial: SoloInitial, readonly mode: TimedMode = "sprint") {
    validateSprintInitial(initial, mode);
    this.initial = { ...initial, handling: { ...initial.handling } };
  }

  get afterSeq(): number { return this.cursor - 1; }
  get started(): boolean { return this.controller !== null; }
  get result(): SprintResult | null { return this.controller?.result ?? null; }
  get blitz(): BlitzHudState | null { return this.controller?.blitz ?? null; }

  get state(): GameState {
    if (!this.controller) throw new Error("Sprint has not started");
    return this.controller.game.saveState();
  }

  get modeState(): SingleplayerReplayState {
    if (!this.controller) throw new Error("Sprint has not started");
    return this.controller.replayState();
  }

  apply(record: SoloRecord): SprintResult | null {
    validateSoloRecord(record);
    if (record.seq !== this.cursor) throw new RangeError("Journal sequence mismatch");
    if (this.terminal) throw new RangeError("Sprint journal continues after the terminal result");

    const op = record.op;
    if (this.start === null) {
      if (op.type !== "tick") throw new RangeError("First operation must be a tick");
      this.start = op.atMs;
      this.controller = new Singleplayer(this.mode, this.initial.seed, op.atMs,
        this.initial.handling, this.initial.width);
    }

    const at = op.type === "handling" ? op.observedAtMs : op.atMs;
    if (this.lastAt >= 0 && at < this.lastAt) throw new RangeError("Sprint clock moved backwards");
    if (at - this.start! > MAX_SOLO_DURATION_MS) throw new RangeError("Duration limit exceeded");

    switch (op.type) {
      case "tick": this.controller!.tick(op.atMs); break;
      case "input": this.controller!.apply(op.input, op.atMs); break;
      case "handling": this.controller!.setHandling(op.handling, op.observedAtMs); break;
      case "pause": throw new RangeError("Sprint does not support pause operations");
    }

    this.lastAt = at;
    this.cursor++;
    if (this.controller!.result) this.terminal = true;
    return this.controller!.result;
  }
}
