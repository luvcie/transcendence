import { expect, test } from "bun:test";
import { canPlace, COLS, ROWS } from "./board";
import { BLITZ_TIME_MS, blitzClearScore, blitzGravityMs, blitzLevelLines } from "./blitz";
import { Game, Input } from "./game";
import { DEFAULT_HANDLING } from "./handling";
import { Piece } from "./pieces";
import { classifySpin } from "./rules";
import { Singleplayer } from "./singleplayer";

// four rows open at column 4 over a row that stops the quad from being an all clear
function quadWell(game: Game, allClear = false) {
  game.board.fill(0);
  Object.assign(game, { piece: Piece.I, rot: 1, x: 2, y: 18 });
  const bottom = allClear ? ROWS : ROWS - 1;
  for (let y = bottom - 4; y < bottom; y++) {
    game.board.fill(Piece.L, y * COLS, (y + 1) * COLS);
    game.board[y * COLS + 4] = 0;
  }
  if (!allClear) game.board[(ROWS - 1) * COLS + 4] = Piece.L;
}

function tDouble(game: Game) {
  game.board.fill(0);
  Object.assign(game, { piece: Piece.T, rot: 1, x: 3, y: 37 });
  for (const y of [38, 39]) game.board.fill(Piece.J, y * COLS, (y + 1) * COLS);
  for (const x of [3, 4, 5]) game.board[38 * COLS + x] = 0;
  game.board[39 * COLS + 4] = 0;
  game.board[37 * COLS + 3] = Piece.J;
}

function landing(game: Game): number {
  let y = game.y;
  while (canPlace(game.board, game.piece, game.rot, game.x, y + 1)) y++;
  return y;
}

const clearScore = (run: Singleplayer) => run.blitz!.score - run.game.dropScore;

test("levels and gravity follow levelspeed 0.42 and levelgbase 0.65", () => {
  expect([1, 2, 3, 4, 5, 10].map(blitzLevelLines)).toEqual([3, 5, 7, 9, 11, Math.ceil(10 * 0.42 * 5)]);
  expect(blitzGravityMs(1)).toBeCloseTo(1000, 9);
  expect(blitzGravityMs(2)).toBeCloseTo(643, 9);
  expect(blitzGravityMs(3)).toBeCloseTo(1000 * 0.636 ** 2, 9);
});

test("clear scores use the guideline table, 1.5x back-to-back and 50 per combo step", () => {
  expect([0, 1, 2, 3, 4].map(lines => blitzClearScore(lines, "none", false, lines ? 1 : 0))).toEqual([0, 100, 300, 500, 800]);
  expect([0, 1, 2, 3, 4].map(lines => blitzClearScore(lines, "mini", false, 0))).toEqual([100, 200, 400, 800, 1600]);
  expect([0, 1, 2, 3, 4].map(lines => blitzClearScore(lines, "full", false, 0))).toEqual([400, 800, 1200, 1600, 2600]);
  expect(blitzClearScore(4, "none", true, 1)).toBe(1200);
  expect(blitzClearScore(2, "full", true, 3)).toBe(1900);
  expect(blitzClearScore(1, "none", false, 5)).toBe(300);
});

test("a quad levels up before it is scored, then back-to-back and combo stack on the new level", () => {
  const run = new Singleplayer("blitz", 108, 0, DEFAULT_HANDLING);
  quadWell(run.game);
  run.apply(Input.HardDrop, 0);
  expect(run.blitz!.level).toBe(2);
  expect(clearScore(run)).toBe(800 * 2);
  expect(run.game.gravity).toBe(blitzGravityMs(2));
  quadWell(run.game);
  run.apply(Input.HardDrop, 10);
  expect(run.blitz!.level).toBe(3);
  expect(clearScore(run)).toBe(1600 + (800 * 1.5 + 50) * 3);
});

test("an all clear adds 3500 times the level", () => {
  const run = new Singleplayer("blitz", 108, 0, DEFAULT_HANDLING);
  quadWell(run.game, true);
  run.apply(Input.HardDrop, 0);
  expect(run.game.lastClear?.allClear).toBe(true);
  expect(clearScore(run)).toBe((800 + 3500) * 2);
});

test("t-spin doubles score as spins and chain back-to-back", () => {
  const run = new Singleplayer("blitz", 108, 0, DEFAULT_HANDLING);
  tDouble(run.game);
  run.apply(Input.RotateCw, 0);
  run.apply(Input.HardDrop, 0);
  expect(run.game.lastClear).toMatchObject({ spin: "full", rows: [38, 39] });
  expect(clearScore(run)).toBe(1200);
  tDouble(run.game);
  run.apply(Input.RotateCw, 10);
  run.apply(Input.HardDrop, 10);
  expect(run.blitz!.level).toBe(2);
  expect(clearScore(run)).toBe(1200 + (1200 * 1.5 + 50) * 2);
});

test("only the three-corner t-spin counts, without the immobile fallback", () => {
  const board = new Uint8Array(COLS * ROWS);
  board.fill(Piece.J, 38 * COLS, 40 * COLS);
  for (const x of [3, 4, 5]) board[38 * COLS + x] = 0;
  board[39 * COLS + 4] = 0;
  board[37 * COLS + 3] = Piece.J;
  expect(classifySpin(board, Piece.T, 2, 3, 37, true, 1, true)).toBe("full");
  expect(classifySpin(board, Piece.T, 2, 3, 37, false, 1, true)).toBe("none");
  board[37 * COLS + 3] = 0;
  board[37 * COLS + 4] = Piece.J;
  expect(classifySpin(board, Piece.T, 2, 3, 37, true, 1)).toBe("mini");
  expect(classifySpin(board, Piece.T, 2, 3, 37, true, 1, true)).toBe("none");
});

test("a single all clear awards points without starting a Blitz B2B chain", () => {
  const run = new Singleplayer("blitz", 108, 0);
  const game = run.game;
  game.board.fill(Piece.L, (ROWS - 1) * COLS);
  game.board.fill(0, (ROWS - 1) * COLS + 3, (ROWS - 1) * COLS + 7);
  Object.assign(game, { piece: Piece.I, rot: 0, x: 3, y: 18 });
  run.apply(Input.HardDrop, 0);
  expect(game.lastClear?.allClear).toBe(true);
  expect(game.stats.chainLength).toBe(0);
  expect(clearScore(run)).toBe(3600);
  quadWell(game);
  run.apply(Input.HardDrop, 20);
  expect(game.stats.b2b).toBe(0);
  expect(clearScore(run)).toBe(3600 + (800 + 50) * 2);
});

test("only Blitz saves drop points and restores them on the board", () => {
  const run = new Singleplayer("blitz", 108, 0);
  run.apply(Input.HardDrop, 0);
  const state = run.game.saveState();
  expect(state.state.dropScore).toBeGreaterThan(0);
  expect(() => run.game.setZen(true)).toThrow(RangeError);
  expect(Game.fromState(state, () => []).saveState()).toEqual(state);
  state.state.dropScore = -1;
  expect(() => Game.fromState(state, () => [])).toThrow(RangeError);
  const sprint = new Singleplayer("sprint", 108, 0);
  sprint.apply(Input.HardDrop, 0);
  expect(sprint.game.saveState().state.dropScore).toBeUndefined();
});

test("soft drop earns 1 per row and hard drop 2 per row", () => {
  const run = new Singleplayer("blitz", 108, 0, { ...DEFAULT_HANDLING, sddas: 0, sdarr: 0 });
  const from = run.game.y;
  const softRows = landing(run.game) - from;
  run.apply(Input.SoftDropDown, 0);
  expect(run.game.y - from).toBe(softRows);
  run.apply(Input.SoftDropUp, 0);
  run.apply(Input.HardDrop, 0);
  expect(run.blitz!.score).toBe(softRows);
  const hardRows = landing(run.game) - run.game.y;
  run.apply(Input.HardDrop, 0);
  expect(run.blitz!.score).toBe(softRows + 2 * hardRows);
});

test("the clock starts on the first input and the game ends complete at two minutes", () => {
  const run = new Singleplayer("blitz", 108, 1000, DEFAULT_HANDLING);
  run.tick(60_000);
  expect(run.blitz!.remainingMs).toBe(BLITZ_TIME_MS);
  run.apply(Input.LeftDown, 60_000);
  run.apply(Input.LeftUp, 60_000);
  run.tick(60_000 + BLITZ_TIME_MS - 1);
  expect(run.result).toBeNull();
  expect(run.blitz!.remainingMs).toBe(1);
  run.tick(60_000 + BLITZ_TIME_MS + 5000);
  expect(run.result).toMatchObject({ outcome: "complete", elapsedMs: BLITZ_TIME_MS, blitz: { level: 1 } });
  expect(run.blitz!.remainingMs).toBe(0);
  run.apply(Input.HardDrop, 60_000 + BLITZ_TIME_MS + 6000);
  expect(run.result!.blitz!.score).toBe(run.blitz!.score);
});

test("topping out ends blitz as failed with the score so far", () => {
  const run = new Singleplayer("blitz", 108, 0, DEFAULT_HANDLING);
  for (let y = 0; y < ROWS; y++) run.game.board.fill(Piece.J, y * COLS + 1, (y + 1) * COLS);
  run.apply(Input.HardDrop, 0);
  expect(run.result).toMatchObject({ outcome: "failed", blitz: { score: 0, level: 1 } });
});
