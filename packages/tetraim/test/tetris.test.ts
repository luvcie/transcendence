import { describe, expect, test } from "bun:test";
import { Piece, SPAWN_Y } from "@42tris/core";
import { decodeTetris, encodeTetris, GUN_FOR_PIECE, Gun, TetrisKey, TetrisRunner, WEAPONS } from "../src";
import { brimmingBoard, riggedBoard, tetrisBoard } from "./boards";

function randomKeys(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const r = s / 2 ** 32;
    return (r < 0.3 ? TetrisKey.Left : r < 0.5 ? TetrisKey.Right : 0)
      | (r * 7 % 1 < 0.05 ? TetrisKey.Rotate : 0) | (r * 13 % 1 < 0.2 ? TetrisKey.SoftDrop : 0) | (r * 29 % 1 < 0.03 ? TetrisKey.Drop : 0)
      | (r * 31 % 1 < 0.04 ? TetrisKey.RotateCcw : 0) | (r * 37 % 1 < 0.03 ? TetrisKey.Rotate180 : 0) | (r * 41 % 1 < 0.02 ? TetrisKey.Hold : 0);
  };
}

describe("tetris board", () => {
  test("rotates both ways, turns 180 and holds", () => {
    const r = TetrisRunner.create(77, 0);
    const g = r.game;
    let seq = 1;
    const press = (keys: number) => { r.step(seq++, keys); r.step(seq++, 0); };
    press(TetrisKey.RotateCcw);
    expect(g.rot).toBe(3);
    press(TetrisKey.Rotate180);
    expect(g.rot).toBe(1);
    press(TetrisKey.Rotate);
    expect(g.rot).toBe(2);
    const first = g.piece, next = g.previews[0] as typeof first;
    press(TetrisKey.Hold);
    expect(g.held).toBe(first);
    expect(g.piece).toBe(next);
    // Once per piece: a second hold does nothing until the next piece.
    press(TetrisKey.Hold);
    expect(g.held).toBe(first);
    expect(g.piece).toBe(next);
  });

  test("is deterministic, and a synced copy continues identically", () => {
    const a = TetrisRunner.create(1234, 100);
    const keys = randomKeys(9);
    const inputs = Array.from({ length: 3000 }, () => keys());
    let b: TetrisRunner | undefined;
    inputs.forEach((k, i) => {
      a.step(101 + i, k);
      if (i === 1500) b = TetrisRunner.fromSync(decodeTetris(encodeTetris(a.sync())));
      else if (b) b.step(101 + i, k);
    });
    expect(a.game.saveState().state.dealt).toBeGreaterThan(10);
    expect(b!.game.saveState()).toEqual(a.game.saveState());
    expect(b!.lines).toBe(a.lines);
  });

  test("a clutch spawn and subsequent hold stay in sync across the wire", () => {
    const runner = TetrisRunner.create(77, 0);
    const g = runner.game;
    Object.assign(g, { piece: Piece.O, x: 8, y: 38, held: Piece.O });
    g.previews[0] = Piece.O;
    g.board.fill(Piece.L, 390, 398);
    g.board[SPAWN_Y * 10 + 4] = Piece.Z;
    runner.step(1, TetrisKey.Drop);
    expect(g.topOut).toBe(false);
    expect(g.y).toBe(SPAWN_Y - 1);
    expect(g.clutchCount).toBe(1);

    const sync = decodeTetris(encodeTetris(runner.sync()));
    const copy = TetrisRunner.fromSync(sync);
    for (const board of [runner, copy]) board.step(2, TetrisKey.Hold);
    expect(copy.sync()).toEqual(runner.sync());
    expect(copy.topOut).toBe(false);
    expect(copy.game.y).toBe(SPAWN_Y - 1);
    expect(copy.game.clutchCount).toBe(1);
    expect(() => TetrisRunner.fromSync({ ...sync, state: { ...sync.state, version: 5 as typeof sync.state.version } })).toThrow();
  });

  test("pieces fall on their own, 1.5 rows per second", () => {
    const t = TetrisRunner.create(5, 0);
    for (let seq = 1; seq <= 60 * 4; seq++) t.step(seq, 0);
    expect(t.game.y).toBe(SPAWN_Y + 6);
  });

  test("holding soft drop speeds the fall up without locking the piece", () => {
    const slow = TetrisRunner.create(5, 0), fast = TetrisRunner.create(5, 0);
    for (let seq = 1; seq <= 30; seq++) {
      slow.step(seq, 0);
      fast.step(seq, TetrisKey.SoftDrop);
    }
    expect(fast.game.y).toBeGreaterThan(slow.game.y + 5);
    expect(fast.game.saveState().state.dealt).toBe(1);
  });

  test("ignores replayed inputs", () => {
    const t = riggedBoard(Piece.I, 0);
    expect(t.step(5, TetrisKey.Drop).locked).toBe(true);
    expect(t.step(5, TetrisKey.Drop).locked).toBe(false);
  });

  test("the piece that clears a line picks the gun", () => {
    const pieces = [Piece.I, Piece.T, Piece.J, Piece.L, Piece.S, Piece.Z, Piece.O] as const;
    expect(pieces.map(p => GUN_FOR_PIECE[p])).toEqual([Gun.I, Gun.T, Gun.JJ, Gun.JJ, Gun.S, Gun.S, Gun.Square]);
    for (const piece of pieces) {
      const t = riggedBoard(piece, 0);
      const r = t.step(1, TetrisKey.Drop);
      expect(r).toEqual({ locked: true, upgrade: GUN_FOR_PIECE[piece], piece });
      expect([t.lines, t.progress]).toEqual([1, 0]);
    }
  });

  test("four lines at once earn the Quad I-Gun: the I-Gun at double rate, four rounds", () => {
    const t = tetrisBoard();
    expect(t.step(1, TetrisKey.Drop)).toEqual({ locked: true, upgrade: Gun.QuadI, piece: Piece.I });
    expect(t.lines).toBe(4);
    const [i, quad] = [WEAPONS[Gun.I]!, WEAPONS[Gun.QuadI]!];
    expect(quad.cooldownTicks).toBe(i.cooldownTicks / 2);
    expect([i.magazine, quad.magazine]).toEqual([1, 4]);
    expect({ ...quad, name: i.name, color: i.color, cooldownTicks: i.cooldownTicks, magazine: i.magazine }).toEqual(i);
  });

  test("a lock that clears nothing gives no gun", () => {
    const t = TetrisRunner.create(5, 0);
    expect(t.step(1, TetrisKey.Drop)).toEqual({ locked: true, upgrade: -1, piece: 0 });
    expect([t.lines, t.progress]).toEqual([0, 0]);
  });

  test("tops out when pieces reach the top", () => {
    const t = brimmingBoard();
    for (let seq = 1; seq <= 10 && !t.topOut; seq++) t.step(seq, TetrisKey.Drop);
    expect(t.topOut).toBe(true);
  });
});
