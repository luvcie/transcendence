import { Game, Input, type GameState, type PieceId } from "@42tris/core";
import { TICK_MS } from "./constants";
import { GUN_FOR_PIECE } from "./weapons";

/**
 * Tetris keys carried by every input. Left and Right are held keys; the others
 * mean "pressed since the previous input".
 */
export const TetrisKey = { Left: 1, Right: 2, Rotate: 4, Flip: 8, Drop: 16 } as const;
export const TETRIS_KEY_MASK = 31;
const HELD_KEYS = TetrisKey.Left | TetrisKey.Right;

/** 1.5 rows per second: the board is a side task, but one that never stops. */
export const TETRIS_GRAVITY_MS = 1000 / 1.5;
export const TETRIS_PREVIEWS = 3;
/** Every this many cleared lines, the piece that cleared the last of them picks a new gun. */
export const LINES_PER_UPGRADE = 4;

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
  lines: number;
  state: GameState;
}

/**
 * A player's tetris board in the arena, driven by the same 60 Hz inputs as
 * their movement. Its clock is the input sequence: input n happens at
 * n × TICK_MS. So the server and the client's prediction, applying the same
 * inputs, produce exactly the same board.
 */
export class TetrisRunner {
  private readonly result: TetrisStep = { locked: false, upgrade: -1, piece: 0 };

  private constructor(readonly game: Game, public held: number, public lines: number, public seq: number) {}

  /** A new board whose clock starts after input `seq`. */
  static create(seed: number, seq: number): TetrisRunner {
    const game = new Game(seed >>> 0, TETRIS_GRAVITY_MS, TETRIS_PREVIEWS);
    game.tick(seq * TICK_MS);
    return new TetrisRunner(game, 0, 0, seq);
  }

  static fromSync(sync: TetrisSync): TetrisRunner {
    return new TetrisRunner(Game.fromState(sync.state, null), sync.held, sync.lines, sync.seq);
  }

  sync(): TetrisSync {
    return { seq: this.seq, held: this.held, lines: this.lines, state: this.game.saveState() };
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
    this.held = keys & HELD_KEYS;
    if (keys & TetrisKey.Rotate) g.apply(Input.RotateCw, now);
    if (keys & TetrisKey.Flip) g.apply(Input.Rotate180, now);
    if (keys & TetrisKey.Drop) g.apply(Input.HardDrop, now);
    g.tick(now);
    for (const event of g.drainEvents()) {
      if (event.type !== "lock") continue;
      r.locked = true;
      const before = this.lines;
      this.lines += event.rows.length;
      if (Math.floor(this.lines / LINES_PER_UPGRADE) > Math.floor(before / LINES_PER_UPGRADE)) {
        r.upgrade = GUN_FOR_PIECE[event.piece];
        r.piece = event.piece;
      }
    }
    return r;
  }
}
