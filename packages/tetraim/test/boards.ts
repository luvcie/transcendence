import { GARBAGE, MINOS, ROWS, SPAWN_Y, spawnX, type PieceId } from "@42tris/core";
import { TetrisRunner } from "../src";

/**
 * A board whose current piece, dropped straight down, completes the bottom row:
 * the row is full except under the piece's lowest cells.
 */
export function riggedBoard(piece: PieceId, lines: number, seq = 0): TetrisRunner {
  const sync = TetrisRunner.create(1, seq).sync();
  const state = structuredClone(sync.state);
  Object.assign(state.state, { piece, rot: 0, x: spawnX(piece), y: SPAWN_Y });
  const cells = MINOS[piece]![0]!;
  let bottom = 0;
  for (let i = 1; i < 8; i += 2) bottom = Math.max(bottom, cells[i]!);
  const row = (ROWS - 1) * 10;
  for (let x = 0; x < 10; x++) state.board[row + x] = GARBAGE;
  for (let i = 0; i < 8; i += 2) if (cells[i + 1] === bottom) state.board[row + spawnX(piece) + cells[i]!] = 0;
  return TetrisRunner.fromSync({ ...sync, lines, state });
}

/** A board full to the brim (with a hole per row, so nothing clears): the next pieces top out. */
export function brimmingBoard(seq = 0): TetrisRunner {
  const sync = TetrisRunner.create(1, seq).sync();
  const state = structuredClone(sync.state);
  for (let y = SPAWN_Y + 2; y < ROWS; y++) for (let x = 1; x < 10; x++) state.board[y * 10 + x] = GARBAGE;
  return TetrisRunner.fromSync({ ...sync, state });
}
