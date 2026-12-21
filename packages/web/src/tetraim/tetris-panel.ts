import { canPlace, GARBAGE, MINOS, ROWS, SPAWN_Y, type PieceId } from "@42tris/core";
import { LINES_PER_UPGRADE, TETRIS_PREVIEWS, type TetrisRunner } from "@42tris/tetraim";

/** The site's piece colours, indexed by piece id (see tile-renderer.ts). */
const COLORS = ["", "#ef4444", "#f97316", "#eab308", "#22c55e", "#22d3ee", "#3b82f6", "#a855f7", "#6b7280"];

const CELL = 13;
const COLS = 10;
/** Rows drawn: the 20 visible ones plus the two spawn rows above, shown dimmed. */
const FIRST_ROW = SPAWN_Y;
const DRAWN_ROWS = ROWS - FIRST_ROW;
const PREVIEW_CELL = 8;
const SIDE = 4 * PREVIEW_CELL + 12;

/**
 * The player's tetris board, drawn in the bottom-left corner with Canvas 2D.
 * It only redraws when something on it changed, which is a few times a second.
 */
export class TetrisPanel {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly lines: HTMLElement;
  private signature = "";

  constructor(private readonly root: HTMLElement) {
    const canvas = root.querySelector<HTMLCanvasElement>("canvas")!;
    this.lines = root.querySelector<HTMLElement>("[data-tetris-lines]")!;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = COLS * CELL + SIDE, height = DRAWN_ROWS * CELL;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    this.ctx = canvas.getContext("2d", { alpha: true })!;
    this.ctx.scale(ratio, ratio);
  }

  /** Shows the board; `active` while the player is steering it. */
  update(runner: TetrisRunner | null, active: boolean) {
    this.root.toggleAttribute("data-active", active && !!runner);
    const g = runner?.game;
    const signature = g ? `${g.piece}:${g.rot}:${g.x}:${g.y}:${g.dealt}:${g.topOut}:${g.held}:${g.holdUsed}:${runner!.lines}:${runner!.progress}` : "none";
    if (signature === this.signature) return;
    this.signature = signature;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, COLS * CELL + SIDE, DRAWN_ROWS * CELL);
    ctx.fillStyle = "rgb(8 10 18 / 0.72)";
    ctx.fillRect(0, 0, COLS * CELL, DRAWN_ROWS * CELL);
    ctx.fillStyle = "rgb(255 255 255 / 0.04)";
    ctx.fillRect(0, 0, COLS * CELL, (ROWS - 20 - FIRST_ROW) * CELL);
    if (!g || !runner) {
      this.lines.textContent = "Starts with the match";
      return;
    }

    const board = g.board;
    for (let y = FIRST_ROW; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const cell = board[y * COLS + x]!;
        if (cell) this.mino(x, y, COLORS[cell === GARBAGE ? 8 : cell]!, g.topOut ? 0.4 : 1);
      }
    }
    if (!g.topOut) {
      const minos = MINOS[g.piece]![g.rot & 3]!;
      let ghost = g.y;
      while (canPlace(board, g.piece, g.rot, g.x, ghost + 1)) ghost++;
      for (let i = 0; i < 8; i += 2) this.mino(g.x + minos[i]!, ghost + minos[i + 1]!, COLORS[g.piece]!, 0.25);
      for (let i = 0; i < 8; i += 2) this.mino(g.x + minos[i]!, g.y + minos[i + 1]!, COLORS[g.piece]!, 1);
    }

    // Next pieces.
    const left = COLS * CELL + 8;
    ctx.fillStyle = "rgb(255 255 255 / 0.55)";
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText("NEXT", left, 10);
    for (let i = 0; i < g.previews.length; i++) {
      const piece = g.previews[i] as PieceId;
      const minos = MINOS[piece]![0]!;
      ctx.fillStyle = COLORS[piece]!;
      for (let j = 0; j < 8; j += 2) {
        ctx.fillRect(left + minos[j]! * PREVIEW_CELL, 18 + i * 3 * PREVIEW_CELL + minos[j + 1]! * PREVIEW_CELL, PREVIEW_CELL - 1, PREVIEW_CELL - 1);
      }
    }

    // The held piece, under the previews; dimmed once used until the next piece.
    const holdTop = 18 + TETRIS_PREVIEWS * 3 * PREVIEW_CELL + 12;
    ctx.fillStyle = "rgb(255 255 255 / 0.55)";
    ctx.fillText("HOLD", left, holdTop);
    if (g.held !== null) {
      const minos = MINOS[g.held]![0]!;
      ctx.globalAlpha = g.holdUsed ? 0.35 : 1;
      ctx.fillStyle = COLORS[g.held]!;
      for (let j = 0; j < 8; j += 2) {
        ctx.fillRect(left + minos[j]! * PREVIEW_CELL, holdTop + 8 + minos[j + 1]! * PREVIEW_CELL, PREVIEW_CELL - 1, PREVIEW_CELL - 1);
      }
      ctx.globalAlpha = 1;
    }

    const toNext = LINES_PER_UPGRADE - runner.progress;
    this.lines.textContent = g.topOut ? "Topped out"
      : `${runner.lines} lines · ${toNext === 1 ? "clear a line" : `${toNext} more`} for a new gun`;
  }

  private mino(x: number, y: number, color: string, alpha: number) {
    if (y < FIRST_ROW) return;
    const ctx = this.ctx;
    const px = x * CELL, py = (y - FIRST_ROW) * CELL;
    ctx.globalAlpha = alpha * (y < ROWS - 20 ? 0.6 : 1);
    ctx.fillStyle = color;
    ctx.fillRect(px + 0.5, py + 0.5, CELL - 1, CELL - 1);
    ctx.fillStyle = "rgb(0 0 0 / 0.25)";
    ctx.fillRect(px + 0.5, py + CELL - 3.5, CELL - 1, 3);
    ctx.globalAlpha = 1;
  }
}
