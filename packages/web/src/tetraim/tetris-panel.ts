import { boardEdges, canPlace, GARBAGE, MINOS, ROWS, SPAWN_Y, type PieceId } from "@42tris/core";
import { LINES_PER_UPGRADE, TETRIS_PREVIEWS, type TetrisRunner } from "@42tris/tetraim";
import type { LoadedSkin } from "../skin-loader";
import { connectionMask, drawTile, pieceConnections, skinFrame } from "../tile-renderer";

const CELL = 13;
const COLS = 10;
/** Rows drawn: the 20 visible ones plus four dimmed rows for spawns and clutch recovery. */
const FIRST_ROW = SPAWN_Y - 1;
const DRAWN_ROWS = ROWS - FIRST_ROW;
const PREVIEW_CELL = 8;
const SIDE = 4 * PREVIEW_CELL + 12;

/**
 * The player's tetris board, drawn in the bottom-left corner with Canvas 2D,
 * in the skin chosen on the site's settings page (Classic colours until it
 * has loaded). It only redraws when something on it changed.
 */
export class TetrisPanel {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly lines: HTMLElement;
  /** Device pixels per CSS pixel: tiles are drawn at full resolution. */
  private readonly ratio: number;
  private signature = "";

  constructor(private readonly root: HTMLElement, private readonly skin: () => LoadedSkin | undefined = () => undefined) {
    const canvas = root.querySelector<HTMLCanvasElement>("canvas")!;
    this.lines = root.querySelector<HTMLElement>("[data-tetris-lines]")!;
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = COLS * CELL + SIDE, height = DRAWN_ROWS * CELL;
    canvas.width = Math.round(width * this.ratio);
    canvas.height = Math.round(height * this.ratio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    this.ctx = canvas.getContext("2d", { alpha: true })!;
  }

  /** Draws again on the next update, for example once a new skin has loaded. */
  invalidate() {
    this.signature = "";
  }

  /** Shows the board; `active` while the player is steering it. */
  update(runner: TetrisRunner | null, active: boolean) {
    this.root.toggleAttribute("data-active", active && !!runner);
    const g = runner?.game;
    const skin = this.skin();
    const frame = skin ? skinFrame(skin) : 0;
    const signature = g
      ? `${g.piece}:${g.rot}:${g.x}:${g.y}:${g.dealt}:${g.topOut}:${g.held}:${g.holdUsed}:${runner!.lines}:${runner!.progress}:${frame}`
      : "none";
    if (signature === this.signature) return;
    this.signature = signature;
    const ctx = this.ctx, r = this.ratio;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.fillStyle = "rgb(8 10 18 / 0.72)";
    ctx.fillRect(0, 0, COLS * CELL * r, DRAWN_ROWS * CELL * r);
    ctx.fillStyle = "rgb(255 255 255 / 0.04)";
    ctx.fillRect(0, 0, COLS * CELL * r, (ROWS - 20 - FIRST_ROW) * CELL * r);
    if (!g || !runner) {
      this.lines.textContent = "Starts with the match";
      return;
    }

    const board = g.board;
    // Connected skins join neighbouring cells of the same piece.
    const edges = skin?.connected ? boardEdges(board) : undefined;
    for (let y = FIRST_ROW; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const cell = board[y * COLS + x]!;
        if (!cell) continue;
        const connections = edges ? connectionMask(edges[y * COLS + x]!) : board[(y - 1) * COLS + x] === cell ? 8 : 0;
        this.mino(x, y, cell === GARBAGE ? 8 : cell, g.topOut ? 0.4 : 1, skin, frame, connections);
      }
    }
    if (!g.topOut) {
      const minos = MINOS[g.piece]![g.rot & 3]!;
      let ghost = g.y;
      while (canPlace(board, g.piece, g.rot, g.x, ghost + 1)) ghost++;
      for (let i = 0; i < 8; i += 2) {
        this.mino(g.x + minos[i]!, ghost + minos[i + 1]!, g.piece, 0.25, skin, frame, pieceConnections(minos, i), true);
      }
      for (let i = 0; i < 8; i += 2) {
        this.mino(g.x + minos[i]!, g.y + minos[i + 1]!, g.piece, 1, skin, frame, pieceConnections(minos, i));
      }
    }

    // Next pieces, then the held one (dimmed once used until the next piece).
    const left = COLS * CELL + 8;
    ctx.fillStyle = "rgb(255 255 255 / 0.55)";
    ctx.font = `${10 * r}px ui-monospace, monospace`;
    ctx.fillText("NEXT", left * r, 10 * r);
    for (let i = 0; i < g.previews.length; i++) this.preview(g.previews[i] as PieceId, left, 18 + i * 3 * PREVIEW_CELL, 1, skin, frame);
    const holdTop = 18 + TETRIS_PREVIEWS * 3 * PREVIEW_CELL + 12;
    ctx.fillStyle = "rgb(255 255 255 / 0.55)";
    ctx.fillText("HOLD", left * r, holdTop * r);
    if (g.held !== null) this.preview(g.held, left, holdTop + 8, g.holdUsed ? 0.35 : 1, skin, frame);

    const toNext = LINES_PER_UPGRADE - runner.progress;
    this.lines.textContent = g.topOut ? "Topped out"
      : `${runner.lines} lines · ${toNext === 1 ? "clear a line" : `${toNext} more`} for a new gun`;
  }

  /** One board cell; the spawn rows above the visible board are dimmed. */
  private mino(x: number, y: number, id: number, alpha: number, skin: LoadedSkin | undefined, frame: number,
    connections: number, ghost = false) {
    if (y < FIRST_ROW) return;
    const ctx = this.ctx, r = this.ratio;
    const size = Math.round(CELL * r);
    ctx.globalAlpha = alpha * (y < ROWS - 20 ? 0.6 : 1);
    drawTile(ctx, id, Math.round(x * CELL * r), Math.round((y - FIRST_ROW) * CELL * r), size, skin, connections, ghost, frame);
    ctx.globalAlpha = 1;
  }

  /** A whole piece in its spawn orientation, at CSS pixel (left, top). */
  private preview(piece: PieceId, left: number, top: number, alpha: number, skin: LoadedSkin | undefined, frame: number) {
    const ctx = this.ctx, r = this.ratio;
    const minos = MINOS[piece]![0]!;
    const size = Math.round(PREVIEW_CELL * r);
    ctx.globalAlpha = alpha;
    for (let j = 0; j < 8; j += 2) {
      drawTile(ctx, piece, Math.round((left + minos[j]! * PREVIEW_CELL) * r), Math.round((top + minos[j + 1]! * PREVIEW_CELL) * r),
        size, skin, pieceConnections(minos, j), false, frame);
    }
    ctx.globalAlpha = 1;
  }
}
