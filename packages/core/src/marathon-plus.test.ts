import { describe, expect, test } from "bun:test";
import { clearRows, iceRowCount, isIceRow } from "./board";
import { Game, Input } from "./game";
import { DEFAULT_HANDLING, FRAME_MS } from "./handling";
import {
  ICE_ROW_MAX_HP,
  MARATHON_BASE_G,
  MARATHON_MAX_G,
  MarathonPlusEngine,
  QP_GRACE_DECAY_SEC,
  marathonGrade,
  qpParamsForStage,
} from "./marathon-plus";
import { GARBAGE, ICE, Piece, SPAWN_Y } from "./pieces";
import { Singleplayer } from "./singleplayer";

function setupLinesAboveIce(game: Game, rowsAbove: number, fillPiece: number = Piece.L, holeCol = 4) {
  const iceRows = iceRowCount(game.board, game.width);
  const baseRow = 40 - iceRows;
  game.board.fill(0, 0, baseRow * game.width);
  for (let i = 1; i <= rowsAbove; i++) {
    const y = baseRow - i;
    game.board.fill(fillPiece, y * game.width, (y + 1) * game.width);
    game.board[y * game.width + holeCol] = 0;
  }
}

// Isolate the director clock from automatic falling. All locks still go through
// Game settlement. Singleplayer tests below advance both clocks together.
function advanceDirector(engine: MarathonPlusEngine, frames: number) {
  const start = engine.replayState().frame;
  for (let f = 1; f <= frames; f++) engine.stepFrame((start + f) * FRAME_MS);
}

function dropRows(engine: MarathonPlusEngine, rows: number) {
  const game = engine.game;
  const ice = iceRowCount(game.board);
  const hole = ice && game.board[(40 - ice) * 10 + 4] === 0 ? 5 : 4;
  setupLinesAboveIce(game, rows, Piece.L, hole);
  game.board[25 * 10] = Piece.Z; // No all clear.
  Object.assign(game, { piece: Piece.I, rot: 1, x: hole - 2, y: SPAWN_Y });
  game.apply(Input.HardDrop, 0);
}

test("Marathon+ rewards ordinary clears and adds combo bonuses to B2B starts and extensions", () => {
  const engine = new MarathonPlusEngine(108);
  expect(engine.hud().meters).toBe(0);
  // An empty lock breaks the combo but preserves B2B. A single does the reverse.
  for (const [rows, gain] of [
    [0, 1], [1, 2], [1, 3], [2, 4], [3, 6], [4, 9], [4, 12], [4, 12],
    [0, 1], [4, 9], [1, 3], [0, 1], [4, 7],
  ]) {
    const before = engine.hud().meters;
    dropRows(engine, rows);
    expect(engine.hud().meters - before).toBe(gain);
  }
  expect(engine.replayState().meters).toBe(70);
  expect(engine.buildResult(0).meters).toBe(70);
});

test("Marathon+ caps the combo bonus at five meters from combo 11 and resets on an empty lock", () => {
  const engine = new MarathonPlusEngine(108);
  for (const gain of [2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7]) {
    const before = engine.hud().meters;
    dropRows(engine, 1);
    expect(engine.hud().meters - before).toBe(gain);
  }
  dropRows(engine, 0);
  const before = engine.hud().meters;
  dropRows(engine, 3);
  expect(engine.hud().meters - before).toBe(4);
});

function singles(engine: MarathonPlusEngine, count: number) {
  for (let i = 0; i < count; i++) {
    dropRows(engine, 0); // Break combo so each single generates zero attack.
    dropRows(engine, 1);
  }
}

function earnPoints(engine: MarathonPlusEngine, target: number) {
  for (let i = 0; i < 100 && engine.hud().level < target; i++) dropRows(engine, 4);
  expect(engine.hud().level).toBeGreaterThanOrEqual(target);
}

function firstIce(engine: MarathonPlusEngine) {
  singles(engine, 87);
  advanceDirector(engine, 601);
  expect(engine.hud().iceHp).toEqual([ICE_ROW_MAX_HP]);
}

describe("core ICE mechanics", () => {
  test("ICE rows have a hole, re-open instead of collapsing on clear, and never grant All Clear while ice remains", () => {
    const g = new Game(108);
    g.pushIceRows([4, 4]);
    expect(iceRowCount(g.board)).toBe(2);
    expect(isIceRow(g.board, 38)).toBe(true);
    expect(isIceRow(g.board, 39)).toBe(true);
    expect(g.board[38 * 10 + 4]).toBe(0);
    expect(g.board[39 * 10 + 4]).toBe(0);

    // Clearing a normal row above ice works normally, AND All Clear is false while ice remains.
    g.board.fill(0, 0, 38 * 10);
    g.board.fill(Piece.L, 37 * 10 + 4, 38 * 10);
    Object.assign(g, { piece: Piece.I, rot: 0, x: 0, y: SPAWN_Y });
    g.apply(Input.HardDrop, 0);
    let lock = g.drainEvents().find(e => e.type === "lock");
    expect(lock?.type === "lock" && lock.rows).toEqual([37]);
    expect(lock?.type === "lock" && lock.allClear).toBe(false);
    expect(iceRowCount(g.board)).toBe(2);

    // Ice indices run from the top of the ice stack to the bottom.
    const rawBoard = g.board.slice();
    rawBoard[38 * 10 + 4] = Piece.I;
    rawBoard[39 * 10 + 4] = Piece.I;
    const raw = clearRows(rawBoard);
    expect(raw.rows).toEqual([38, 39]);
    expect(raw.garbage).toBe(true);
    expect(raw.hitIce).toEqual([0, 1]);
    expect(rawBoard[38 * 10 + 4]).toBe(0);
    expect(rawBoard[39 * 10 + 4]).toBe(0);
    expect(rawBoard[38 * 10 + 0]).toBe(ICE);
    expect(rawBoard[39 * 10 + 0]).toBe(ICE);
  });

  test("removeIceRows shatters targeted ice rows while normal garbage inserts ABOVE remaining ice", () => {
    let nextEffect: { holes: number[]; removeIceRows?: number[] } = { holes: [], removeIceRows: [] };
    const g = new Game(108, 500, 5, DEFAULT_HANDLING, 0, () => nextEffect);
    g.pushIceRows([2, 6, 6]); // ice[0]=row 37 (hole 2), ice[1]=row 38 (hole 6), ice[2]=row 39 (hole 6)
    expect(iceRowCount(g.board)).toBe(3);

    // Place a tracking block at row 36 col 0 and remove ice[0] (row 37) while inserting 2 normal garbage rows.
    g.board[36 * 10 + 0] = Piece.O;
    nextEffect = { holes: [1, 5], removeIceRows: [0] };
    Object.assign(g, { piece: Piece.O, rot: 0, x: 8, y: SPAWN_Y });
    g.apply(Input.HardDrop, 0);

    // The lower two ice rows retain their holes.
    expect(iceRowCount(g.board)).toBe(2);
    expect(g.board[38 * 10 + 6]).toBe(0);
    expect(g.board[39 * 10 + 6]).toBe(0);
    expect(g.board.subarray(38 * 10).filter((_, x) => (x % 10) !== 6).every(c => c === ICE)).toBe(true);
    // Above ice: 2 garbage rows inserted at rows 36 and 37 (holes at 1 then 5).
    expect(g.board[36 * 10 + 1]).toBe(0);
    expect(g.board[36 * 10 + 0]).toBe(GARBAGE);
    expect(g.board[37 * 10 + 5]).toBe(0);
    expect(g.board[37 * 10 + 0]).toBe(GARBAGE);
    // The marker drops one row, then rises two.
    expect(g.board[35 * 10 + 0]).toBe(Piece.O);
  });

  test("pushIceRows lifts the active piece out of collision and detects top-out overflow", () => {
    const g = new Game(108);
    // Position O piece near the bottom (occupies rows 38 and 39)
    Object.assign(g, { piece: Piece.O, rot: 0, x: 4, y: 38 });
    const yBefore = g.y;
    g.pushIceRows([2, 2, 2]);
    expect(g.topOut).toBe(false);
    expect(g.y).toBe(yBefore - 3);
    expect(iceRowCount(g.board)).toBe(3);

    // Fill top buffer row 0 to trigger overflow when pushing ice
    g.board[0] = Piece.Z;
    g.pushIceRows([5]);
    expect(g.topOut).toBe(true);
  });

  test("setGravity scales fallAcc proportionally and survives GameState round-trips", () => {
    const g = new Game(108, 500);
    g.tick(0);
    g.apply(Input.RotateCw, 250); // fallAcc = 250 / 500 = 0.5 cells
    g.setGravity(200);
    expect(g.gravity).toBe(200);
    const state = JSON.parse(JSON.stringify(g.saveState()));
    expect(state.state.fallAcc).toBeCloseTo(100, 6);
    const restored = Game.fromState(state, null);
    expect(restored.gravity).toBe(200);
    expect(() => g.setGravity(0)).toThrow(RangeError);
    expect(() => g.setGravity(Infinity)).toThrow(RangeError);
  });
});

describe("TETR.IO Quick Play parity curves", () => {
  test("qpParamsForStage keeps Stage 1 clean, Stage 2 mild, and ramps QP messiness/favor/warning delay", () => {
    const s1 = qpParamsForStage(1, 0);
    expect(s1.qpTier).toBe(1);
    expect(s1.messinessInner).toBe(0);
    expect(s1.messinessChange).toBe(0);
    expect(s1.messinessCenter).toBe(true);
    expect(s1.garbageFavor).toBe(30);
    expect(s1.phaseFrames).toBe(150);

    const s2 = qpParamsForStage(2, 0);
    expect(s2.qpTier).toBe(2);
    expect(s2.messinessInner).toBe(0);
    expect(s2.messinessChange).toBeCloseTo(0.075, 6);
    expect(s2.messinessCenter).toBe(true);
    expect(s2.garbageFavor).toBe(27);
    expect(s2.phaseFrames).toBe(135);

    const s3 = qpParamsForStage(3, 0);
    expect(s3.qpTier).toBe(3);
    expect(s3.messinessInner).toBeCloseTo(0.03, 6);
    expect(s3.messinessChange).toBeCloseTo(0.075, 6);
    expect(s3.messinessCenter).toBe(true);
    expect(s3.garbageFavor).toBe(24);
    expect(s3.phaseFrames).toBe(120);

    const s6 = qpParamsForStage(6, 0);
    expect(s6.messinessInner).toBeCloseTo(0.12, 6);
    expect(s6.messinessChange).toBeCloseTo(0.30, 6);
    expect(s6.messinessCenter).toBe(true);
    expect(s6.phaseFrames).toBe(75);

    const s7 = qpParamsForStage(7, 0);
    expect(s7.messinessInner).toBeCloseTo(0.15, 6);
    expect(s7.messinessChange).toBeCloseTo(0.375, 6);
    expect(s7.messinessCenter).toBe(false);
    expect(s7.phaseFrames).toBe(60);

    const s12 = qpParamsForStage(12, 0);
    expect(s12.qpTier).toBe(10);
    expect(s12.messinessInner).toBeCloseTo(0.30, 6);
    expect(s12.messinessChange).toBeCloseTo(0.75, 6);
    expect(s12.garbageFavor).toBe(3);
    expect(s12.phaseFrames).toBe(15);

    // Targeting grace softens messiness on Stage 3+ exactly per QP formula
    const graced = qpParamsForStage(7, 6);
    expect(graced.messinessInner).toBeCloseTo(0.15 - 0.015 * 6, 6);
    expect(graced.messinessChange).toBeCloseTo(0.375 - 0.0375 * 6, 6);
  });
});

describe("Marathon+ opening and adaptive pressure", () => {
  test("the fourth line opens the gate with no banked budget, even after a long wait", () => {
    const engine = new MarathonPlusEngine(108);
    advanceDirector(engine, 60 * 300);
    expect(engine.hud()).toMatchObject({ stage: 1, gravityG: MARATHON_BASE_G, pendingGarbage: 0, frostEnabled: false });
    singles(engine, 3);
    advanceDirector(engine, 60 * 300);
    expect(engine.replayState()).toMatchObject({ attackBudget: 0, incomingApm: 0, nextPacketId: 0, received: 0 });
    expect(engine.game.stats).toMatchObject({ attack: 0, lines: 3 });
    singles(engine, 1);
    advanceDirector(engine, 1);
    expect(engine.replayState().attackBudget).toBeGreaterThan(0);
    expect(engine.hud().pendingGarbage).toBe(0);
    advanceDirector(engine, 60 * 30);
    expect(engine.hud().pendingGarbage).toBe(0);
    advanceDirector(engine, 60 * 30);
    expect(engine.hud()).toMatchObject({ pendingGarbage: 2, pendingPhase: "spawn", stage: 1 });
    expect(engine.game.stats.attack).toBe(0);
  });

  test("a first quad opens the gate, with a clean two-row warning and no catch-up on overflow", () => {
    const engine = new MarathonPlusEngine(777);
    dropRows(engine, 4);
    expect(engine.game.stats).toMatchObject({ lines: 4, attack: 4 });
    advanceDirector(engine, 60);
    expect(engine.replayState().attackBudget).toBeGreaterThan(0);
    const phases = new Set<string>();
    for (let f = 0; f < 60 * 45; f++) {
      advanceDirector(engine, 1);
      const hud = engine.hud();
      if (hud.pendingGarbage) phases.add(hud.pendingPhase);
      if (hud.pendingPhase === "spawn") break;
    }
    expect([...phases]).toEqual(["travel", "caution", "danger", "spawn"]);
    expect(engine.hud().pendingGarbage).toBe(2);

    advanceDirector(engine, 60 * 120);
    expect(engine.hud().pendingGarbage).toBe(4);
    const { attackBudget } = engine.replayState();
    advanceDirector(engine, 60 * 120);
    expect(engine.replayState().attackBudget).toBe(attackBudget);
    const holes: number[] = [];
    for (let i = 0; i < 2; i++) {
      dropRows(engine, 0);
      for (let row = 38; row <= 39; row++) {
        const cells = engine.game.board.subarray(row * 10, (row + 1) * 10);
        expect(cells).toContain(GARBAGE);
        holes.push(cells.indexOf(0));
      }
    }
    expect(new Set(holes).size).toBe(1);
    expect(holes[0]).toBeGreaterThanOrEqual(2);
    expect(holes[0]).toBeLessThanOrEqual(7);
    advanceDirector(engine, 60);
    expect(engine.hud()).toMatchObject({ received: 4, pendingGarbage: 0 });
  });

  test("sustained attack brings prompt pressure, then slows without losing points or stage", () => {
    const pro = new MarathonPlusEngine(1234);
    const beginner = new MarathonPlusEngine(1234);
    for (let i = 0; i < 10; i++) {
      dropRows(pro, 0);
      dropRows(pro, 4);
      singles(beginner, 1);
      advanceDirector(pro, 4 * 60);
      advanceDirector(beginner, 4 * 60);
      if (i === 4) {
        expect(pro.replayState().nextPacketId).toBeGreaterThan(0);
        expect(beginner.replayState().nextPacketId).toBe(0);
      }
    }
    expect(pro.game.stats).toMatchObject({ attack: 49, lines: 40 });
    expect(beginner.game.stats).toMatchObject({ attack: 0, lines: 10 });
    expect(beginner.replayState().incomingApm).toBeLessThan(5);
    expect(pro.replayState().incomingApm).toBeGreaterThan(35);
    expect(pro.hud().canceled).toBeGreaterThan(0);
    const { stage, level } = pro.hud();
    advanceDirector(pro, 60 * 90);
    expect(pro.replayState().incomingApm).toBeLessThan(7);
    expect(pro.hud()).toMatchObject({ stage, level });
  });

  test("danger reduces new pressure at every tier without charging it back on recovery", () => {
    for (const target of [20, 2400]) {
      const safe = new MarathonPlusEngine(108);
      const high = new MarathonPlusEngine(108);
      for (const engine of [safe, high]) {
        earnPoints(engine, target);
      }
      high.game.board[24 * 10] = Piece.Z;
      advanceDirector(safe, 60);
      advanceDirector(high, 60);
      expect(high.replayState().isDanger).toBe(true);
      expect(high.replayState().attackBudget).toBeLessThan(safe.replayState().attackBudget / 2);
      high.game.board[24 * 10] = 0;
      advanceDirector(high, 60);
      advanceDirector(safe, 60);
      expect(high.replayState().isDanger).toBe(false);
      expect(high.replayState().attackBudget).toBeLessThan(safe.replayState().attackBudget);
    }
  });

  test("large packets wind up in chunks and reserve queue space before arrival", () => {
    const engine = new MarathonPlusEngine(999);
    earnPoints(engine, 2700);
    let sawWindup = false;
    for (let sec = 0; sec < 100; sec++) {
      advanceDirector(engine, 60);
      const state = engine.replayState();
      const reserved = state.windupChunks.reduce((n, wave) => n + wave.lines, 0);
      expect(engine.hud().pendingGarbage + reserved).toBeLessThanOrEqual(12);
      if (state.windupChunks.length >= 2) sawWindup = true;
      dropRows(engine, 4);
    }
    expect(sawWindup).toBe(true);
    expect(engine.replayState().incomingApm).toBeLessThanOrEqual(110);
    expect(QP_GRACE_DECAY_SEC[1]).toBe(4.8);
    expect(QP_GRACE_DECAY_SEC[10]).toBe(0.2);
  });
});

describe("B2B, Surge, cancellation, Ice damage, Frost, Re-Freeze, and Gravity", () => {
  test("B2B / Surge charges, cancels queued garbage FIFO, and combo-blocks insertion", () => {
    const engine = new MarathonPlusEngine(108);
    const g = engine.game;
    singles(engine, 4);
    advanceDirector(engine, 60 * 60);
    expect(engine.hud().pendingPhase).toBe("spawn");
    const beforePending = engine.hud().pendingGarbage;
    expect(beforePending).toBeGreaterThan(0);

    // A quad cancels pending garbage and blocks insertion for this placement.
    setupLinesAboveIce(g, 4, Piece.L, 4);
    Object.assign(g, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
    g.apply(Input.HardDrop, 0);

    expect(g.board.some(c => c === GARBAGE)).toBe(false);
    expect(engine.hud().canceled).toBeGreaterThan(0);
    expect(engine.hud().sent + engine.hud().canceled).toBeGreaterThanOrEqual(4);

    // Chain 5 more Quads to reach B2B 5 (Surge 5), then break B2B with a Single to release Surge.
    for (let i = 0; i < 5; i++) {
      setupLinesAboveIce(g, 4, Piece.L, 4);
      Object.assign(g, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
      g.apply(Input.HardDrop, 0);
    }
    expect(g.stats.b2b).toBe(5);
    expect(g.stats.surge).toBe(5);

    const sentBefore = engine.hud().sent;
    const canceledBefore = engine.hud().canceled;
    setupLinesAboveIce(g, 1, Piece.L, 4);
    // Make row 39 missing 2 cells on cols 4..5 for O-piece Single
    g.board[39 * 10 + 5] = 0;
    Object.assign(g, { piece: Piece.O, rot: 0, x: 4, y: SPAWN_Y });
    g.apply(Input.HardDrop, 0);
    expect(g.stats.surge).toBe(0);
    expect(engine.hud().sent + engine.hud().canceled).toBeGreaterThanOrEqual(sentBefore + canceledBefore + 5);
  });

  test("only a direct hit damages ice", () => {
    // The garbage and ice holes are in different columns.
    const engineIndirect = new MarathonPlusEngine(42);
    const gi = engineIndirect.game;
    firstIce(engineIndirect);
    const origHole = gi.board.subarray(39 * 10, 40 * 10).indexOf(0);
    expect(origHole).toBeGreaterThanOrEqual(2);
    expect(origHole).toBeLessThanOrEqual(7);
    const otherHole = origHole === 2 ? 7 : 2;
    setupLinesAboveIce(gi, 4, GARBAGE, otherHole);
    Object.assign(gi, { piece: Piece.I, rot: 1, x: otherHole - 2, y: SPAWN_Y });
    gi.apply(Input.HardDrop, 0);
    expect(gi.lastClear?.rows).toHaveLength(4);
    expect(engineIndirect.hud().iceHp).toEqual([6]);
    expect(engineIndirect.hud().iceShattered).toBe(0);

    // The same ice row loses one HP when its own hole is filled.
    gi.board.fill(0, 0, 39 * 10);
    gi.board[25 * 10 + ((origHole + 1) % 10)] = Piece.Z;
    Object.assign(gi, { piece: Piece.I, rot: 1, x: origHole - 2, y: SPAWN_Y });
    gi.apply(Input.HardDrop, 0);
    expect(gi.lastClear?.rows).toEqual([39]);
    expect(engineIndirect.hud().iceDamaged).toBe(1);
    expect(gi.board[39 * 10 + origHole]).toBe(0);
    expect(engineIndirect.hud().iceHp).toEqual([5]);
    expect(engineIndirect.hud().iceShattered).toBe(0);
  });

  test("a quad shatters the ice it completes even at the start of a chain", () => {
    const engineQuad = new MarathonPlusEngine(42);
    const gq = engineQuad.game;
    firstIce(engineQuad);
    const qHole = gq.board.subarray(39 * 10, 40 * 10).indexOf(0);
    setupLinesAboveIce(gq, 3, Piece.L, qHole);
    gq.board[25 * 10 + ((qHole + 1) % 10)] = Piece.Z;
    Object.assign(gq, { piece: Piece.I, rot: 1, x: qHole - 2, y: SPAWN_Y });
    gq.apply(Input.HardDrop, 0);
    expect(gq.lastClear?.rows).toHaveLength(4);
    expect(gq.lastClear?.stats.chainLength).toBe(1);
    expect(engineQuad.hud().iceDamaged).toBe(0);
    expect(iceRowCount(gq.board)).toBe(0);
    expect(engineQuad.hud().iceHp).toEqual([]);
    expect(engineQuad.hud().iceShattered).toBe(1);
  });

  test("an L-spin single in a chain shatters ice at full HP", () => {
    const engineB2b = new MarathonPlusEngine(42);
    const gb = engineB2b.game;
    singles(engineB2b, 85);
    dropRows(engineB2b, 4);
    expect(gb.stats.chainLength).toBe(1);
    advanceDirector(engineB2b, 601);
    const bHole = gb.board.subarray(39 * 10, 40 * 10).indexOf(0);
    gb.board.fill(0, 0, 39 * 10);
    // Block L around (x = bHole, y = 37) after Rotate180 so it locks immobile on row 38 + foot in (bHole, 39).
    gb.board[(37) * 10 + bHole] = Piece.O;
    gb.board[(37) * 10 + bHole + 1] = Piece.O;
    gb.board[(38) * 10 + bHole - 1] = Piece.O;
    if (bHole + 3 < 10) gb.board[(38) * 10 + bHole + 3] = Piece.O;
    gb.board[25 * 10 + ((bHole + 1) % 10)] = Piece.O;
    Object.assign(gb, { piece: Piece.L, rot: 0, x: bHole, y: 37 });
    const beforeSpin = engineB2b.hud().meters;
    gb.apply(Input.Rotate180, 0);
    gb.apply(Input.HardDrop, 0);
    expect(gb.lastClear?.spin).toBe("mini");
    expect(gb.lastClear?.rows).toEqual([39]);
    expect(gb.lastClear?.stats.chainLength).toBe(2);
    expect(engineB2b.hud().meters - beforeSpin).toBe(10); // B2B L-spin at combo 2.
    expect(engineB2b.hud().iceHp).toEqual([]);
    expect(engineB2b.hud().iceShattered).toBe(1);
  });

  test("shattering the upper ice row preserves the lower one", () => {
    let nextEffect: { holes: number[]; removeIceRows?: number[] } = { holes: [] };
    const gm = new Game(108, 500, 5, DEFAULT_HANDLING, 0, placement => {
      if (placement.hitIce?.length) return nextEffect;
      return [];
    });
    gm.pushIceRows([3, 7]);
    gm.board[25 * 10 + 0] = Piece.Z;
    Object.assign(gm, { piece: Piece.I, rot: 1, x: 1, y: SPAWN_Y }); // col 3
    nextEffect = { holes: [], removeIceRows: [0] };
    gm.apply(Input.HardDrop, 0);
    expect(iceRowCount(gm.board)).toBe(1);
    expect(gm.board[39 * 10 + 7]).toBe(0);
    expect(gm.board[39 * 10 + 3]).toBe(ICE);
  });

  test("a first T-spin single shatters only the ice row it completes", () => {
    const engine = new MarathonPlusEngine(42);
    const game = engine.game;
    firstIce(engine);
    singles(engine, 20);
    advanceDirector(engine, 50 * 60);
    game.board.fill(0, 0, 380);
    expect(engine.hud().iceHp).toEqual([6, 6]);
    const hole = game.board.subarray(380, 390).indexOf(0);
    const lower = game.board.slice(390);
    game.board[360 + hole - 1] = Piece.L;
    Object.assign(game, { piece: Piece.T, rot: 0, x: hole - 1, y: 36 });
    const beforeSpin = engine.hud().meters;
    game.apply(Input.Rotate180, 0);
    game.apply(Input.HardDrop, 0);
    expect(game.lastClear).toMatchObject({ spin: "full", rows: [38] });
    expect(engine.hud().meters - beforeSpin).toBe(8); // First B2B clear at combo 1.
    expect(engine.hud().iceHp).toEqual([6]);
    expect(game.board.slice(390)).toEqual(lower);
  });

  test("the first four ice rows line up for a quad, then the hole changes even after a full shatter", () => {
    const engine = new MarathonPlusEngine(42);
    const game = engine.game;
    firstIce(engine);
    const hole = game.board.subarray(390).indexOf(0);
    for (let wave = 2; wave <= 4; wave++) {
      singles(engine, 20);
      advanceDirector(engine, 50 * 60);
      expect(game.board.subarray(390).indexOf(0)).toBe(hole);
    }

    setupLinesAboveIce(game, 0);
    Object.assign(game, { piece: Piece.I, rot: 1, x: hole - 2, y: SPAWN_Y });
    game.apply(Input.HardDrop, 0);
    expect(game.lastClear?.rows).toEqual([36, 37, 38, 39]);
    expect(engine.hud()).toMatchObject({ iceShattered: 4, iceHp: [] });

    singles(engine, 20);
    advanceDirector(engine, 50 * 60);
    expect(engine.hud().iceHp).toEqual([ICE_ROW_MAX_HP]);
    expect(game.board.subarray(390).indexOf(0)).not.toBe(hole);
  });

  test("a double wave that adds the fourth ice row keeps both holes aligned", () => {
    const engine = new MarathonPlusEngine(77);
    earnPoints(engine, 1500);
    while (engine.hud().meters < 260) dropRows(engine, 4);
    advanceDirector(engine, 601);
    const board = engine.game.board;
    const hole = board.subarray(390).indexOf(0);
    for (let wave = 2; wave <= 4; wave++) {
      singles(engine, 20);
      advanceDirector(engine, 50 * 60);
    }
    expect(iceRowCount(board)).toBe(7);
    for (let row = 33; row <= 37; row++) {
      expect(board.subarray(row * 10, (row + 1) * 10).indexOf(0)).toBe(hole);
    }
    expect(board.subarray(380, 390)).toEqual(board.subarray(390));
    expect(board.subarray(390).indexOf(0)).not.toBe(hole);
  });

  test("frost starts at 260 m, with a visible warning and more progress for each wave", () => {
    const fast = new MarathonPlusEngine(55);
    earnPoints(fast, 300);
    expect(fast.hud().meters).toBeLessThan(260);
    advanceDirector(fast, 1);
    expect(fast.hud().frostEnabled).toBe(false);
    while (fast.hud().meters < 260) dropRows(fast, 4);
    advanceDirector(fast, 1);
    expect(fast.hud()).toMatchObject({ frostCountdownSec: 10, callout: "FROST APPROACHING" });
    advanceDirector(fast, 599);
    expect(fast.hud().iceHp).toEqual([]);
    advanceDirector(fast, 1);
    expect(fast.hud().iceHp).toEqual([6]);
    advanceDirector(fast, 180 * 60);
    expect(fast.hud()).toMatchObject({ frostWaves: 1, frostCountdownSec: null });

    const slow = new MarathonPlusEngine(55);
    singles(slow, 86);
    dropRows(slow, 0);
    expect(slow.hud().meters).toBe(259);
    advanceDirector(slow, 180 * 60);
    expect(slow.hud().frostEnabled).toBe(false);
    dropRows(slow, 0);
    expect(slow.hud().meters).toBe(260);
    advanceDirector(slow, 601);
    expect(slow.hud()).toMatchObject({ frostWaves: 1, level: 86 });
    singles(slow, 20);
    advanceDirector(slow, 50 * 60 - 1);
    expect(slow.hud().frostWaves).toBe(1);
    advanceDirector(slow, 1);
    expect(slow.hud().frostWaves).toBe(2);
  });

  test("late-game refreeze regenerates damaged ice after eight seconds", () => {
    const late = new MarathonPlusEngine(77);
    const gl = late.game;
    earnPoints(late, 2100);
    while (late.hud().meters < 260) dropRows(late, 4);
    dropRows(late, 1); // Spend the accumulated surge before chipping ice.
    advanceDirector(late, 601);

    // Chip the top ice row directly through its own hole
    const topIceY = 40 - iceRowCount(gl.board);
    const lateHole = gl.board.subarray(topIceY * 10, (topIceY + 1) * 10).indexOf(0);
    gl.board.fill(0, 0, topIceY * 10);
    gl.board[25 * 10 + ((lateHole + 1) % 10)] = Piece.Z;
    Object.assign(gl, { piece: Piece.I, rot: 1, x: lateHole - 2, y: SPAWN_Y });
    gl.apply(Input.HardDrop, 0);
    const hpAfterChip = late.hud().iceHp[0];
    expect(hpAfterChip).toBeLessThan(ICE_ROW_MAX_HP);

    advanceDirector(late, 479);
    expect(late.hud().iceHp[0]).toBe(hpAfterChip);
    advanceDirector(late, 1);
    expect(late.hud().refreezeFlash).toBe(true);
    expect(late.hud().iceHp[0]).toBeGreaterThan(hpAfterChip);
  });

  test("gravity eases toward an earned speed and never exceeds 3G", () => {
    const engine = new MarathonPlusEngine(108);
    advanceDirector(engine, 60 * 180);
    expect(engine.hud().gravityG).toBe(MARATHON_BASE_G);
    earnPoints(engine, 500);
    const p = engine.hud().level;
    const target = 0.02 + p / 40000 + p ** 2 / 1e7;
    advanceDirector(engine, 1);
    expect(engine.hud().gravityG).toBeGreaterThan(MARATHON_BASE_G);
    expect(engine.hud().gravityG).toBeLessThan(0.021);
    advanceDirector(engine, 60 * 40);
    expect(engine.hud().gravityG).toBeCloseTo(target, 4);
    expect(engine.game.gravity).toBeCloseTo(FRAME_MS / engine.hud().gravityG, 8);
    earnPoints(engine, 6000);
    advanceDirector(engine, 60 * 100);
    expect(engine.hud().gravityG).toBeCloseTo(MARATHON_MAX_G, 6);
    expect(engine.hud().gravityG).toBeLessThanOrEqual(3);
  });

  test("iceHp stays synchronized with board ice rows if a frost wave causes top-out", () => {
    const engine = new MarathonPlusEngine(91);
    const g = engine.game;
    firstIce(engine);
    singles(engine, 20);

    const hole = g.board.subarray(39 * 10, 40 * 10).indexOf(0);
    g.board.fill(0, 0, 39 * 10);
    g.board[25 * 10 + ((hole + 1) % 10)] = Piece.Z;
    Object.assign(g, { piece: Piece.I, rot: 1, x: hole - 2, y: SPAWN_Y });
    g.apply(Input.HardDrop, 0);
    expect(engine.hud().iceHp).toEqual([ICE_ROW_MAX_HP - 1]);

    advanceDirector(engine, 40 * 60);
    expect(engine.hud().frostCountdownSec).toBe(10);
    g.board[0] = Piece.Z;
    advanceDirector(engine, 600);
    expect(g.topOut).toBe(true);
    expect(engine.hud().iceHp.length).toBe(iceRowCount(g.board, g.width));
    expect(engine.hud().iceHp[0]).toBe(ICE_ROW_MAX_HP - 1);
  });
});

describe("Singleplayer Marathon+ determinism & pause", () => {
  test("run grades follow the Tetra League rank order", () => {
    const ranks = [[0, "D"], [100, "D+"], [200, "C-"], [300, "C"], [400, "C+"],
      [500, "B-"], [600, "B"], [700, "B+"], [800, "A-"], [900, "A"], [1000, "A+"],
      [1150, "S-"], [1300, "S"], [1450, "S+"], [1600, "SS"], [1800, "U"], [2200, "X"], [2600, "X+"]] as const;
    for (let i = 0; i < ranks.length; i++) {
      expect(marathonGrade(ranks[i][0])).toBe(ranks[i][1]);
      if (i > 0) expect(marathonGrade(ranks[i][0] - 1)).toBe(ranks[i - 1][1]);
    }
  });

  test("progress rewards attack equally whether it is sent or cancels garbage", () => {
    const sent = new MarathonPlusEngine(108);
    const blocked = new MarathonPlusEngine(108);
    const queue = (blocked as unknown as { queue: { id: number; lines: number; status: "travel"; phaseFrames: number; framesInStatus: number }[] }).queue;
    queue.push({ id: 1, lines: 20, status: "travel", phaseFrames: 100, framesInStatus: 0 });
    for (const engine of [sent, blocked]) {
      const g = engine.game;
      g.apply(Input.HardDrop, 0);
      expect(engine.hud().level).toBe(0);
      setupLinesAboveIce(g, 4);
      g.board[25 * g.width] = Piece.Z;
      Object.assign(g, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
      g.apply(Input.HardDrop, 1);
      expect(g.lastClear?.rows).toHaveLength(4);
    }
    expect(sent.hud().sent).toBeGreaterThan(0);
    expect(blocked.hud().canceled).toBeGreaterThan(0);
    expect(sent.hud().level).toBe(20);
    expect(blocked.hud().level).toBe(sent.hud().level);
    expect(blocked.replayState().recentPace).toBe(sent.replayState().recentPace);
  });

  test("results and replay state retain peak streaks and clear totals after a break", () => {
    const engine = new MarathonPlusEngine(108);
    const g = engine.game;
    setupLinesAboveIce(g, 2);
    g.board[38 * g.width + 3] = g.board[38 * g.width + 5] = 0;
    g.board[37 * g.width + 3] = Piece.L;
    Object.assign(g, { piece: Piece.T, rot: 1, x: 3, y: 37 });
    g.apply(Input.RotateCw, 0);
    g.apply(Input.HardDrop, 0);
    expect(g.lastClear).toMatchObject({ spin: "full", rows: [38, 39] });

    for (const lines of [4, 4, 2, 0]) {
      setupLinesAboveIce(g, lines);
      Object.assign(g, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
      g.apply(Input.HardDrop, 0);
    }
    expect(g.stats).toMatchObject({ b2b: 0, combo: -1 });
    const totals = { maxB2b: 2, maxCombo: 3, tSpinDoubles: 1, quads: 2 };
    expect(engine.replayState()).toMatchObject(totals);
    expect(engine.buildResult(0)).toMatchObject(totals);
  });

  test("coarse ticks, 60Hz ticks, and irregular ticks produce identical state and terminal result", () => {
    const inputs: [number, number][] = [
      [100, Input.RotateCw],
      [150, Input.HardDrop],
      [820.25, Input.LeftDown],
      [940.5, Input.LeftUp],
      [980, Input.HardDrop],
      [2100.75, Input.Hold],
      [2500, Input.HardDrop],
    ];
    const play = (stepMode: "coarse" | "60hz" | "irregular") => {
      const run = new Singleplayer("marathon", 108, 0);
      setupLinesAboveIce(run.game, 4);
      Object.assign(run.game, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
      run.apply(Input.HardDrop, 0);
      let idx = 0;
      const stepTo = (target: number) => {
        while (idx < inputs.length && inputs[idx][0] <= target) {
          run.apply(inputs[idx][1] as typeof Input.HardDrop, inputs[idx][0]);
          idx++;
        }
        run.tick(target);
      };
      if (stepMode === "coarse") {
        stepTo(5000);
        stepTo(60000);
      } else if (stepMode === "60hz") {
        for (let f = 1; f <= 3600; f++) stepTo(f * FRAME_MS);
      } else {
        for (let t = 7; t <= 60000; t += 13.7) stepTo(t);
        stepTo(60000);
      }
      // Run until top-out in coarse or fine steps
      for (let t = 60500; !run.result && t < 600000; t += stepMode === "coarse" ? 500 : 16) {
        run.tick(t);
      }
      return {
        game: run.game.saveState(),
        marathon: run.marathonReplayState(),
        result: run.result,
      };
    };

    const a = play("coarse");
    const b = play("60hz");
    const c = play("irregular");
    expect(a.result?.outcome).toBe("failed");
    expect(a.marathon!.nextPacketId).toBeGreaterThan(0);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  test("pause/resume cleanly freezes elapsed time, gravity, Attack Director, and Frost timers", () => {
    const run = new Singleplayer("marathon", 108, 0);
    // Before first input: clock stays at 0
    run.tick(10000);
    expect(run.started).toBe(false);
    expect(run.elapsedMs).toBe(0);

    for (let i = 0; i < 21; i++) {
      setupLinesAboveIce(run.game, 4);
      Object.assign(run.game, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
      run.apply(Input.HardDrop, 10000);
    }
    expect(run.started).toBe(true);
    run.tick(15000);
    expect(run.elapsedMs).toBe(5000);

    const beforePause = run.marathonReplayState()!;
    expect(beforePause.nextFrostFrame).not.toBeNull();
    expect(beforePause.incomingApm).toBeGreaterThan(0);
    run.setPaused(true, 15100);
    const pausedAt = run.elapsedMs;
    const pausedSnap = run.marathonReplayState()!;
    run.tick(90000);
    run.apply(Input.HardDrop, 90500);
    expect(run.elapsedMs).toBe(pausedAt);
    expect(run.marathonReplayState()).toEqual(pausedSnap);

    run.setPaused(false, 91000);
    run.tick(91500);
    expect(run.elapsedMs).toBe(pausedAt + 500);
    expect(run.marathonReplayState()!.frame).toBeGreaterThan(beforePause.frame);
  });

  test("coincident game and Marathon+ deadlines run both steps at the shared timestamp", () => {
    const run = new Singleplayer("marathon", 108, 0);
    setupLinesAboveIce(run.game, 4);
    Object.assign(run.game, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
    run.apply(Input.HardDrop, 0);

    for (let f = 1; f <= 10; f++) {
      const deadline = f * FRAME_MS;
      expect(run.game.nextStepAt).toBe(deadline);
      run.tick(deadline);
      expect(run.marathonReplayState()!.frame).toBe(f);
      expect(run.marathonReplayState()!.lastTickMs).toBe(deadline);
    }

    // Trigger a frost wave top-out on the exact coincident deadline of a game step.
    const frostRun = new Singleplayer("marathon", 91, 0);
    for (let i = 0; i < 87; i++) {
      setupLinesAboveIce(frostRun.game, 0);
      Object.assign(frostRun.game, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
      frostRun.apply(Input.HardDrop, 0);
      setupLinesAboveIce(frostRun.game, 1);
      frostRun.game.board[25 * 10] = Piece.Z;
      Object.assign(frostRun.game, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
      frostRun.apply(Input.HardDrop, 0);
    }
    frostRun.tick(FRAME_MS);
    expect(frostRun.marathonReplayState()!.nextFrostFrame).toBe(601);
    frostRun.tick(600 * FRAME_MS);
    expect(frostRun.result).toBeNull();
    expect(frostRun.game.nextStepAt).toBe(601 * FRAME_MS);
    frostRun.game.board[0] = Piece.Z;
    frostRun.tick(601 * FRAME_MS);
    expect(frostRun.result?.outcome).toBe("failed");
    expect(frostRun.result?.elapsedMs).toBe(601 * FRAME_MS);
    expect(frostRun.marathonReplayState()!.frame).toBe(601);
  });
});

test("time alone does not advance the stage and earned grades stay a surprise until results", () => {
  const engine = new MarathonPlusEngine(42);
  advanceDirector(engine, 60 * 60);
  expect(engine.hud().stage).toBe(1);
  expect(engine.hud().callout).toBeNull();
  const game = engine.game;
  for (let i = 0; i < 10 && engine.hud().grade === "D"; i++) {
    setupLinesAboveIce(game, 4, Piece.L, 4);
    Object.assign(game, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
    game.apply(Input.HardDrop, 60_001 + i);
  }
  expect(engine.hud().grade).not.toBe("D");
  expect(engine.hud().callout).toBeNull();
});

test("contact requires a live chain in Beyond and remembers the first qualifying lock", () => {
  const engine = new MarathonPlusEngine(108);
  for (let i = 0; i < 38; i++) dropRows(engine, 4);
  expect(engine.game.stats.b2b).toBe(37);
  expect(engine.buildResult(0).contactMeters).toBeNull();
  while (engine.hud().meters < 2500) dropRows(engine, 1);
  expect(engine.buildResult(0).maxB2b).toBe(37);
  expect(engine.buildResult(0).contactMeters).toBeNull();

  for (let i = 0; i < 37; i++) dropRows(engine, 4);
  expect(engine.game.stats.b2b).toBe(36);
  expect(engine.buildResult(0).contactMeters).toBeNull();
  dropRows(engine, 4);
  const first = engine.hud().meters;
  expect(engine.buildResult(0).contactMeters).toBe(first);
  dropRows(engine, 4);
  dropRows(engine, 1);
  expect(engine.game.stats.b2b).toBe(0);
  expect(engine.game.topOut).toBe(false);
  expect(engine.replayState().contactMeters).toBe(first);
  expect(engine.buildResult(0).contactMeters).toBe(first);
});

test("arriving in Beyond with all lights already lit counts on the crossing lock", () => {
  const engine = new MarathonPlusEngine(109);
  for (let i = 0; i < 38; i++) dropRows(engine, 4);
  Object.assign(engine, { meters: 2499 });
  dropRows(engine, 0);
  expect(engine.buildResult(0).contactMeters).toBe(2500);
  expect(new MarathonPlusEngine(109).buildResult(0).contactMeters).toBeNull();
});
