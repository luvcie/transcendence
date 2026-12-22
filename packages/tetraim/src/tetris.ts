import { DEFAULT_HANDLING, Game, HANDLING_MAX, Input, type GameState, type Handling, type PieceId } from "@42tris/core";
import { TICK_MS } from "./constants";
import { Gun, GUN_FOR_PIECE } from "./weapons";

/**
 * Tetris keys carried by every input. Left, Right and SoftDrop are held keys;
 * Rotate and Drop (hard drop) mean "pressed since the previous input".
 */
export const TetrisKey = { Left: 1, Right: 2, Rotate: 4, SoftDrop: 8, Drop: 16, RotateCcw: 32, Rotate180: 64, Hold: 128 } as const;
export const TETRIS_KEY_MASK = 255;
const HELD_KEYS = TetrisKey.Left | TetrisKey.Right | TetrisKey.SoftDrop;

/** 1.5 rows per second: the board is a side task, but one that never stops. */
export const TETRIS_GRAVITY_MS = 1000 / 1.5;
export const TETRIS_PREVIEWS = 3;
/**
 * Every this many cleared lines, the piece that cleared the last of them picks
 * a new gun: at 1, every clear does. Progress toward the next one (at more
 * than 1) is lost on death, and so is the gun.
 */
export const LINES_PER_UPGRADE = 1;

export interface TetrisStep {
  /** A piece locked this step. */
  locked: boolean;
  /** The gun earned this step, or -1. */
  upgrade: number;
  /** The piece that earned it. */
  piece: PieceId | 0;
}

/** Everything needed to continue a board exactly, as sent from server to client. */
export interface TetrisSync {
  /** The last input applied. */
  seq: number;
  held: number;
  /** Lines cleared this match. */
  lines: number;
  /** Lines cleared toward the next gun; reset on death. */
  progress: number;
  state: GameState;
}

/**
 * A player's tetris board in the arena, driven by the same 60 Hz inputs as
 * their movement. Its clock is the input sequence: input n happens at
 * n × TICK_MS. So the server and the client's prediction, applying the same
 * inputs, produce exactly the same board.
 */
/**
 * A player's handling (DAS, ARR, soft-drop DAS and ARR, in frames) from the
 * site's settings, as sent when joining. Anything missing or out of range
 * falls back to the engine's default for that value.
 */
export function cleanHandling(value: unknown): Handling {
  const out = { ...DEFAULT_HANDLING };
  if (!value || typeof value !== "object") return out;
  for (const key of Object.keys(DEFAULT_HANDLING) as (keyof Handling)[]) {
    const n = (value as Record<string, unknown>)[key];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= HANDLING_MAX[key]) out[key] = n;
  }
  return out;
}

export class TetrisRunner {
  private readonly result: TetrisStep = { locked: false, upgrade: -1, piece: 0 };

  private constructor(
    readonly game: Game, public held: number, public lines: number, public progress: number, public seq: number,
  ) {}

  /** A new board whose clock starts after input `seq`, with the player's handling. */
  static create(seed: number, seq: number, handling: Handling = DEFAULT_HANDLING): TetrisRunner {
    const game = new Game(seed >>> 0, TETRIS_GRAVITY_MS, TETRIS_PREVIEWS, cleanHandling(handling));
    game.tick(seq * TICK_MS);
    return new TetrisRunner(game, 0, 0, 0, seq);
  }

  static fromSync(sync: TetrisSync): TetrisRunner {
    return new TetrisRunner(Game.fromState(sync.state, null), sync.held, sync.lines, sync.progress, sync.seq);
  }

  sync(): TetrisSync {
    return { seq: this.seq, held: this.held, lines: this.lines, progress: this.progress, state: this.game.saveState() };
  }

  get topOut(): boolean { return this.game.topOut; }

  /** Applies input `seq` and its keys. */
  step(seq: number, keys: number): TetrisStep {
    const r = this.result;
    r.locked = false; r.upgrade = -1; r.piece = 0;
    if (seq <= this.seq) return r;
    this.seq = seq;
    const g = this.game;
    if (g.topOut) return r;
    const now = seq * TICK_MS;
    const changed = (keys ^ this.held) & HELD_KEYS;
    if (changed & TetrisKey.Left) g.apply(keys & TetrisKey.Left ? Input.LeftDown : Input.LeftUp, now);
    if (changed & TetrisKey.Right) g.apply(keys & TetrisKey.Right ? Input.RightDown : Input.RightUp, now);
    // Soft drop speeds the fall up while held; it never locks the piece by itself.
    if (changed & TetrisKey.SoftDrop) g.apply(keys & TetrisKey.SoftDrop ? Input.SoftDropDown : Input.SoftDropUp, now);
    this.held = keys & HELD_KEYS;
    if (keys & TetrisKey.Hold) g.apply(Input.Hold, now);
    if (keys & TetrisKey.Rotate) g.apply(Input.RotateCw, now);
    if (keys & TetrisKey.RotateCcw) g.apply(Input.RotateCcw, now);
    if (keys & TetrisKey.Rotate180) g.apply(Input.Rotate180, now);
    if (keys & TetrisKey.Drop) g.apply(Input.HardDrop, now);
    g.tick(now);
    for (const event of g.drainEvents()) {
      if (event.type !== "lock") continue;
      r.locked = true;
      this.lines += event.rows.length;
      this.progress += event.rows.length;
      // Lines past the target carry over toward the next gun.
      if (this.progress >= LINES_PER_UPGRADE) {
        this.progress %= LINES_PER_UPGRADE;
        // A tetris, four lines at once (only an I can), earns the Quad I-Gun.
        r.upgrade = event.rows.length === 4 ? Gun.QuadI : GUN_FOR_PIECE[event.piece];
        r.piece = event.piece;
      }
    }
    return r;
  }
}
