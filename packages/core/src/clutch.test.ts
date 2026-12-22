import { expect, test } from "bun:test";
import { COLS, ROWS } from "./board";
import { Game, Input } from "./game";
import { DEFAULT_HANDLING } from "./handling";
import { Piece, SPAWN_Y, type PieceId } from "./pieces";

// The O completes the bottom row away from the spawn columns. A blocker
// shifts down one row on clear, so start it one row above its target.
function clearWith(g: Game, next: PieceId, x = 4, blockedRows = 1) {
  g.previews[0] = next;
  g.board.fill(Piece.L, (ROWS - 1) * COLS, ROWS * COLS - 2);
  for (let i = 0; i < blockedRows; i++) g.board[(SPAWN_Y - i) * COLS + x] = Piece.Z;
  Object.assign(g, { piece: Piece.O, rot: 0, x: 8, y: ROWS - 2 });
  g.apply(Input.HardDrop, g.stats.pieces + 1);
}

test("a four-wide centre well remains playable when the sides extend above the ceiling", () => {
  const g = new Game(108);
  for (let y = 12; y < ROWS; y++) {
    g.board.fill(Piece.L, y * COLS, y * COLS + 3);
    g.board.fill(Piece.J, y * COLS + 7, (y + 1) * COLS);
  }
  Object.assign(g, { piece: Piece.I, rot: 0, x: 3, y: SPAWN_Y });
  g.apply(Input.HardDrop, 0);
  expect(g.topOut).toBe(false);
  expect(g.stats.lines).toBe(1);
  expect(g.y).toBe(SPAWN_Y);
  expect(g.clutchCount).toBe(0);
});

test("locking above the visible ceiling survives if the next piece fits above row 19", () => {
  const g = new Game(108);
  g.board.fill(Piece.J, 19 * COLS, 20 * COLS - 1);
  Object.assign(g, { piece: Piece.O, rot: 0, x: 0, y: SPAWN_Y });
  g.apply(Input.HardDrop, 0);
  expect(g.board[17 * COLS]).toBe(Piece.O);
  expect(g.board[18 * COLS]).toBe(Piece.O);
  expect(g.topOut).toBe(false);
  expect(g.y).toBe(SPAWN_Y);
  expect(g.clutchCount).toBe(0);
});

test.each(["next", "hold"])("a blocked %s spawn without a clear tops out", source => {
  const hold = source === "hold";
  const g = new Game(108);
  g.held = Piece.O;
  g.previews[0] = Piece.I;
  g.board[(SPAWN_Y + (hold ? 0 : 1)) * COLS + 4] = Piece.Z;
  Object.assign(g, { piece: Piece.O, rot: 0, x: 0, y: SPAWN_Y });
  g.apply(Input.HardDrop, 0);
  if (hold) {
    expect(g.topOut).toBe(false);
    g.apply(Input.Hold, 1);
  }
  expect(g.lastWasClear).toBe(false);
  expect(g.topOut).toBe(true);
  expect(g.clutchCount).toBe(0);
});

test("clutch uses the nearest legal row, counts consecutive recoveries and resets on normal spawn", () => {
  const g = new Game(108);
  clearWith(g, Piece.O, 4, 2);
  expect(g.topOut).toBe(false);
  expect(g.y).toBe(SPAWN_Y - 2);
  expect(g.saveState().state.lowestY).toBe(g.y);
  expect(g.clutchCount).toBe(1);
  g.board.fill(0);
  clearWith(g, Piece.O);
  expect(g.y).toBe(SPAWN_Y - 1);
  expect(g.clutchCount).toBe(2);
  g.board.fill(0);
  g.apply(Input.HardDrop, 3);
  expect(g.lastWasClear).toBe(false);
  expect(g.clutchCount).toBe(0);
});

test.each([3, 4])("hold after a clutch keeps the count with a blocker in column %i", x => {
  const g = new Game(108);
  g.held = Piece.O;
  clearWith(g, Piece.I, x);
  expect(g.clutchCount).toBe(1);
  g.apply(Input.Hold, 2);
  expect(g.topOut).toBe(false);
  expect(g.piece).toBe(Piece.O);
  expect(g.y).toBe(x === 3 ? SPAWN_Y : SPAWN_Y - 1);
  expect(g.clutchCount).toBe(1);
});

test("the horizontal I can recover into row zero, survive a checkpoint and undo in Zen", () => {
  const g = new Game(108);
  g.setZen(true);
  clearWith(g, Piece.I, 4, SPAWN_Y + 1);
  expect(g.y).toBe(-1);
  expect(g.lastWasClear).toBe(true);
  expect(g.clutchCount).toBe(1);
  const copy = Game.fromState(JSON.parse(JSON.stringify(g.saveState())), null);
  expect(copy.saveState()).toEqual(g.saveState());
  expect(g.undo(2)).toBe(true);
  expect(g.lastWasClear).toBe(false);
  expect(g.clutchCount).toBe(0);
});

test("one free row cannot fit a two-row piece", () => {
  const g = new Game(108);
  clearWith(g, Piece.O, 4, SPAWN_Y + 1);
  expect(g.topOut).toBe(true);
  expect(g.y).toBe(SPAWN_Y);
});

test.each([1, 2])("incoming garbage can block row zero or overflow the board despite a clear (%i rows)", rows => {
  const g = new Game(108, 500, 5, DEFAULT_HANDLING, 0, () => [0, 1].slice(0, rows));
  const dealt = g.dealt;
  g.board[(SPAWN_Y + 1) * COLS + 4] = Piece.Z;
  clearWith(g, Piece.I, 4, SPAWN_Y + 1);
  expect(g.lastWasClear).toBe(true);
  expect(g.topOut).toBe(true);
  expect(g.dealt).toBe(dealt + (rows === 1 ? 1 : 0));
});
