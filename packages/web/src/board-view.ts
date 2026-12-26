import { ICE, ICE_ROW_MAX_HP, ROWS, VISIBLE_ROWS, MINOS, boardEdges, canPlace, cellAt, type GameState } from "@42tris/core";
import { canvasPixelWidth, fastSkins, fitCanvas } from "./canvas-resolution";
import type { LoadedSkin } from "./skin-loader";
import { connectionMask, drawIceTile, drawTile, pieceConnections, skinFrame } from "./tile-renderer";
import { snapshotDisplay, type GameDisplay } from "./game-display";
import { observeLock } from "./piece-effects";

export interface IceBoardState {
  readonly hp: readonly number[];
  readonly maxHp: number;
  readonly flash?: boolean;
}

type BoardView = Pick<GameDisplay, "board" | "piece" | "rot" | "x" | "y" | "starting" | "topOut"> & Partial<Pick<GameDisplay, "lastClear">>;
type BoardPaint = { -readonly [K in Exclude<keyof BoardView, "board" | "lastClear">]: BoardView[K] } & {
  board: Uint8Array; edges: Uint8Array; cell: number; lineWidth: number;
  skin?: LoadedSkin; frame: number; ghost: boolean; fast: boolean; iceKey: string;
};

const painted = new WeakMap<HTMLCanvasElement, BoardPaint>();
export const BUFFER_ROWS = 4;
const TOTAL_ROWS = VISIBLE_ROWS + BUFFER_ROWS;
const topRow = ROWS - TOTAL_ROWS;

function forgetBoard(event: Event) {
  painted.delete(event.currentTarget as HTMLCanvasElement);
}

function sameCells(previous: Uint8Array, current: ArrayLike<number>) {
  for (let i = 0; i < current.length; i++) if (previous[i] !== current[i]) return false;
  return true;
}

function drawFallingPiece(ctx: CanvasRenderingContext2D, game: BoardView, y: number, cell: number,
  skin: LoadedSkin | undefined, frame: number, ghost: boolean) {
  const minos = MINOS[game.piece][game.rot];
  for (let i = 0; i < 8; i += 2) {
    const py = y + minos[i + 1] - topRow;
    if (py >= 0) drawTile(ctx, game.piece, (game.x + minos[i]) * cell, py * cell,
      cell, skin, pieceConnections(minos, i), ghost, frame);
  }
}

export function drawSnapshot(ctx: CanvasRenderingContext2D, state: GameState, skin?: LoadedSkin, ghost = false) {
  drawBoard(ctx, snapshotDisplay(state), skin, ghost);
}

export function drawBoard(ctx: CanvasRenderingContext2D, game: BoardView, skin?: LoadedSkin, ghost = true, ice?: IceBoardState) {
  const canvas = ctx.canvas;
  const width = game.board.length / ROWS;
  const oldWidth = canvas.width, oldHeight = canvas.height;
  const cell = fitCanvas(canvas, width, TOTAL_ROWS);
  const lineWidth = canvasPixelWidth(canvas);
  const edges = skin?.connected ? boardEdges(game.board) : undefined;
  const frame = skin ? skinFrame(skin) : 0;
  const iceKey = ice ? `${ice.maxHp}:${ice.flash ? 1 : 0}:${ice.hp.join(",")}` : "";
  let last = painted.get(canvas);
  observeLock(canvas, last, game.lastClear, topRow);
  if (last && oldWidth === width * cell && oldHeight === TOTAL_ROWS * cell
    && last.cell === cell && last.lineWidth === lineWidth && last.skin === skin && last.frame === frame && last.ghost === ghost && last.fast === fastSkins
    && last.iceKey === iceKey
    && last.piece === game.piece && last.rot === game.rot && last.x === game.x && last.y === game.y
    && last.starting === game.starting && last.topOut === game.topOut
    && last.board.length === game.board.length && sameCells(last.board, game.board)
    && (!edges || sameCells(last.edges, edges))) return;
  if (!last || last.board.length !== game.board.length) {
    if (!last) canvas.addEventListener?.("contextrestored", forgetBoard);
    last = { board: new Uint8Array(game.board.length), edges: new Uint8Array(game.board.length),
      cell, lineWidth, skin, frame, ghost, fast: fastSkins, iceKey, piece: game.piece, rot: game.rot, x: game.x, y: game.y,
      starting: game.starting, topOut: game.topOut };
    painted.set(canvas, last);
  }
  last.cell = cell; last.lineWidth = lineWidth; last.skin = skin; last.frame = frame; last.ghost = ghost; last.fast = fastSkins; last.iceKey = iceKey;
  last.piece = game.piece; last.rot = game.rot; last.x = game.x; last.y = game.y;
  last.starting = game.starting; last.topOut = game.topOut;
  last.board.set(game.board);
  if (edges) last.edges.set(edges);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const iceRows = ice?.hp.length ?? 0;
  for (let y = 0; y < TOTAL_ROWS; y++) {
    const boardRow = topRow + y;
    for (let x = 0; x < width; x++) {
      const id = cellAt(game.board, x, boardRow);
      if (id === ICE) {
        const iceIndex = boardRow - (ROWS - iceRows);
        const hp = iceIndex >= 0 && iceIndex < iceRows ? ice!.hp[iceIndex] : ICE_ROW_MAX_HP;
        const maxHp = ice?.maxHp ?? ICE_ROW_MAX_HP;
        drawIceTile(ctx, x * cell, y * cell, cell, x, boardRow, hp, maxHp, skin, frame, !fastSkins, !!ice?.flash);
      } else if (id) {
        const connections = edges ? connectionMask(edges[boardRow * width + x])
          : boardRow > 0 && cellAt(game.board, x, boardRow - 1) === id ? 8 : 0;
        drawTile(ctx, id, x * cell, y * cell, cell, skin, connections, false, frame);
      }
    }
  }
  if (!game.starting) {
    if (ghost && !game.topOut) {
      let y = game.y;
      while (canPlace(game.board, game.piece, game.rot, game.x, y + 1)) y++;
      if (y !== game.y) {
        ctx.globalAlpha = .25;
        drawFallingPiece(ctx, game, y, cell, skin, frame, true);
        ctx.globalAlpha = 1;
      }
    }
    drawFallingPiece(ctx, game, game.y, cell, skin, frame, false);
  }
  const skyHeight = BUFFER_ROWS * cell;
  const totalHeight = TOTAL_ROWS * cell;
  ctx.lineWidth = lineWidth;
  const halfLine = lineWidth / 2;
  ctx.strokeStyle = "#333";
  ctx.beginPath();
  for (let x = 1; x < width; x++) {
    ctx.moveTo(x * cell + halfLine, skyHeight); ctx.lineTo(x * cell + halfLine, totalHeight);
  }
  for (let y = 1; y < VISIBLE_ROWS; y++) {
    ctx.moveTo(0, skyHeight + y * cell + halfLine); ctx.lineTo(width * cell, skyHeight + y * cell + halfLine);
  }
  ctx.stroke();
  ctx.strokeStyle = "#444";
  ctx.beginPath();
  ctx.moveTo(halfLine, skyHeight); ctx.lineTo(halfLine, totalHeight);
  ctx.moveTo(width * cell - halfLine, skyHeight); ctx.lineTo(width * cell - halfLine, totalHeight);
  ctx.moveTo(0, totalHeight - halfLine); ctx.lineTo(width * cell, totalHeight - halfLine);
  ctx.stroke();
  ctx.strokeStyle = "#555";
  ctx.beginPath();
  ctx.moveTo(0, skyHeight + halfLine); ctx.lineTo(width * cell, skyHeight + halfLine);
  ctx.stroke();
  ctx.lineWidth = 1;
}
