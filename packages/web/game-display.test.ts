import { expect, test } from "bun:test";
import { boardEdges, COLS, Game, Input, INITIAL_STATS, Piece, type GameState } from "@42tris/core";
import { bindGameStats, snapshotDisplay } from "./src/game-display";
import { BUFFER_ROWS, drawBoard } from "./src/board-view";
import { fastSkins, setFastSkins } from "./src/canvas-resolution";
import { drawPiecePreview } from "./src/tile-renderer";
import { BUILTIN_SKINS } from "./src/skin-catalog";
import { FakeDocument } from "./test-dom";

function playedGame() {
  const game = new Game(123, 500, 5);
  game.tick(0);
  game.setZen(true);
  game.apply(Input.Hold, 1);
  game.apply(Input.HardDrop, 2);
  return game;
}

function freeze(value: unknown) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}

test("display adapter reads only presentation fields from a frozen snapshot, with no Game methods", () => {
  const snapshot = playedGame().saveState();
  snapshot.settlementRequired = true;
  const before = structuredClone(snapshot);
  freeze(snapshot);
  const allowed = new Set(["board", "previews", "state", "lastResult", "zenEnabled"]);
  const guarded = new Proxy(snapshot, {
    get(target, key) {
      if (!allowed.has(String(key))) throw new Error(`Rendering read simulation field ${String(key)}`);
      return Reflect.get(target, key);
    },
  });
  const display = snapshotDisplay(guarded);
  expect(Array.from(display.board)).toEqual(snapshot.board);
  expect(display.previews).toBe(snapshot.previews);
  for (const key of ["piece", "rot", "x", "y", "topOut", "paused", "held", "holdUsed", "clutchCount"] as const) {
    expect(display[key]).toBe(snapshot.state[key]);
  }
  expect(display.starting).toBe(false);
  expect(display.zen).toBe(true);
  expect(display.lastClear).toBe(snapshot.lastResult);
  expect(display.stats).toBe(snapshot.lastResult!.stats);
  for (const key of ["tick", "apply", "undo", "restoreState", "bag", "config"]) expect(key in display).toBe(false);
  expect(snapshot).toEqual(before);
});

test("display flags and initial statistics do not require a lock result or undo history", () => {
  const snapshot = new Game(456, 500, 5, undefined, 250).saveState();
  snapshot.state.paused = true;
  snapshot.state.topOut = true;
  snapshot.state.holdUsed = true;
  const display = snapshotDisplay(snapshot);
  expect(display.starting).toBe(true);
  expect(display.paused).toBe(true);
  expect(display.topOut).toBe(true);
  expect(display.holdUsed).toBe(true);
  expect(display.stats).toBe(INITIAL_STATS);
  expect(display.lastClear).toBeNull();
  expect(display.zen).toBe(false);
});

function context() {
  const calls: unknown[][] = [];
  const ctx = {
    canvas: { width: 300, height: 720 }, globalAlpha: 1, fillStyle: "", strokeStyle: "",
    clearRect(...args: number[]) { calls.push(["clear", ...args]); },
    fillRect(...args: number[]) { calls.push(["fill", this.globalAlpha, this.fillStyle, ...args]); },
    drawImage(...args: unknown[]) { calls.push(["image", this.globalAlpha, ...args]); },
    strokeRect(...args: number[]) { calls.push(["rect", ...args]); },
    beginPath() {}, moveTo(...args: number[]) { calls.push(["moveTo", this.strokeStyle, ...args]); },
    lineTo(...args: number[]) { calls.push(["lineTo", this.strokeStyle, ...args]); }, stroke() {},
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

test("snapshot display draws the same board, flat ghost, hold and next previews across every builtin skin", () => {
  const game = playedGame();
  const snapshot: GameState = game.saveState();
  const before = structuredClone(snapshot);
  freeze(snapshot);
  const display = snapshotDisplay(snapshot);
  for (const def of BUILTIN_SKINS) {
    const skin = def.url ? { def, tile: def.tile || 30, image: {} as HTMLImageElement } : undefined;
    const actual = context(), reference = context();
    drawBoard(actual.ctx, display, skin, true);
    drawBoard(reference.ctx, game, skin, true);
    expect(actual.calls.some(call => call[0] === "fill" && call[1] === .25)).toBe(true);
    expect(actual.calls.some(call => call[0] === "image" && call[1] === .25)).toBe(false);
    const preview = (ctx: CanvasRenderingContext2D, view: typeof display) => {
      if (view.held !== null) drawPiecePreview(ctx, view.held, 30, 150, 90, 0, skin);
      for (let i = 0; i < view.previews.length; i++) {
        drawPiecePreview(ctx, view.previews[i] as typeof view.piece, 30, 150, 90, i * 90, skin);
      }
    };
    preview(actual.ctx, display);
    preview(reference.ctx, game);
    expect(actual.calls).toEqual(reference.calls);
  }
  expect(snapshot).toEqual(before);
});

test("drawBoard keeps grid strokes 1.5 CSS pixels wide on a small fast-skin board", () => {
  const { ctx } = context();
  const width = 90;
  Object.assign(ctx.canvas, {
    style: { setProperty() {} },
    getBoundingClientRect: () => ({ width }),
  });
  const strokes: number[] = [];
  ctx.stroke = () => { strokes.push(ctx.lineWidth * width / ctx.canvas.width); };
  const previous = fastSkins;
  try {
    setFastSkins(true);
    drawBoard(ctx, new Game(108), undefined, false);
    expect(strokes[0]).toBeCloseTo(1.5);
    expect(ctx.lineWidth).toBe(1);
  } finally {
    setFastSkins(previous);
  }
});

test("board drawing skips unchanged frames and paints mutable cells and connections", () => {
  const { ctx, calls } = context();
  const game = playedGame();
  const skin = { def: BUILTIN_SKINS[0], tile: 30, image: {} as HTMLCanvasElement, connected: true };
  const paints = () => calls.filter(call => call[0] === "clear").length;
  drawBoard(ctx, game, skin);
  drawBoard(ctx, game, skin);
  expect(paints()).toBe(1);
  const last = game.board.length - 1;
  game.board[last] = 1;
  drawBoard(ctx, game, skin);
  boardEdges(game.board)[last] = 1;
  drawBoard(ctx, game, skin);
  ctx.canvas.width = 0;
  drawBoard(ctx, game, skin);
  expect(paints()).toBe(4);
});

test("drawBoard renders buffer rows 16..19, clutched falling pieces above ceiling, and grid/ceiling at row 20", () => {
  const { ctx, calls } = context();
  const game = new Game(108);
  game.board[17 * COLS + 0] = Piece.Z; // buffer row 17 -> canvas y = (17 - 16) * 30 = 30
  Object.assign(game, { piece: Piece.O, rot: 0, x: 4, y: 16 }); // clutched O at rows 16..17 -> canvas y = 0, 30
  drawBoard(ctx, game, undefined, false);
  expect(ctx.canvas.height).toBe((20 + BUFFER_ROWS) * 30);
  // Stack block in buffer row 17 at x=0 -> fillRect(0, 30, 30, 30)
  expect(calls.some(call => call[0] === "fill" && call[3] === 0 && call[4] === 30 && call[5] === 30 && call[6] === 30)).toBe(true);
  // Falling O piece mino at row 16 -> canvas y = 0
  expect(calls.some(call => call[0] === "fill" && call[3] === 120 && call[4] === 0)).toBe(true);
  // Ceiling line drawn at skyHeight = BUFFER_ROWS * 30 = 120 (+ 0.5)
  expect(calls.some(call => call[0] === "moveTo" && call[1] === "#555" && call[2] === 0 && call[3] === 120.5)).toBe(true);
  expect(calls.some(call => call[0] === "lineTo" && call[1] === "#555" && call[2] === 300 && call[3] === 120.5)).toBe(true);
  // Interior grid lines start at skyHeight (120), never above ceiling
  const gridMoves = calls.filter(call => call[0] === "moveTo" && call[1] === "#333");
  expect(gridMoves.length).toBeGreaterThan(0);
  expect(gridMoves.every(call => (call[3] as number) >= 120)).toBe(true);
});

test("bindGameStats formats Clutch labels on clearing placements and omits them on non-clear or zero clutchCount", () => {
  const doc = new FakeDocument();
  const update = bindGameStats(doc as unknown as Document);
  const base = snapshotDisplay(new Game(108).saveState());
  const makeDisplay = (rows: number[], clutchCount: number) => ({
    ...base,
    clutchCount,
    lastClear: {
      type: "lock" as const, sequence: 1, atMs: 0, piece: Piece.I,
      rows, spin: "none" as const, allClear: false, stats: { ...INITIAL_STATS, pieces: 1, lines: rows.length },
      attacks: [], finesse: base.finesse,
    },
  });

  update(makeDisplay([39], 1));
  expect(doc.querySelector("#clear-label").textContent).toBe("Single\nClutch");

  update(makeDisplay([38, 39], 2));
  expect(doc.querySelector("#clear-label").textContent).toBe("Double\nDouble Clutch");

  update(makeDisplay([39], 10));
  expect(doc.querySelector("#clear-label").textContent).toBe("Single\nDeca Clutch");

  update(makeDisplay([39], 11));
  expect(doc.querySelector("#clear-label").textContent).toBe("Single\nClutch ×11");

  update(makeDisplay([], 2));
  expect(doc.querySelector("#clear-label").textContent).toBe("");

  update(makeDisplay([39], 0));
  expect(doc.querySelector("#clear-label").textContent).toBe("Single");
});
