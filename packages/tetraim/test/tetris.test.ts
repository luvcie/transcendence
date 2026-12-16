import { describe, expect, test } from "bun:test";
import { Piece, SPAWN_Y } from "@42tris/core";
import { decodeTetris, encodeTetris, GUN_FOR_PIECE, Gun, TetrisKey, TetrisRunner } from "../src";
import { brimmingBoard, riggedBoard } from "./boards";

function randomKeys(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const r = s / 2 ** 32;
    return (r < 0.3 ? TetrisKey.Left : r < 0.5 ? TetrisKey.Right : 0)
      | (r * 7 % 1 < 0.05 ? TetrisKey.Rotate : 0) | (r * 13 % 1 < 0.02 ? TetrisKey.Flip : 0) | (r * 29 % 1 < 0.03 ? TetrisKey.Drop : 0);
  };
}

describe("tetris board", () => {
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

  test("pieces fall on their own, 1.5 rows per second", () => {
    const t = TetrisRunner.create(5, 0);
    for (let seq = 1; seq <= 60 * 4; seq++) t.step(seq, 0);
    expect(t.game.y).toBe(SPAWN_Y + 6);
  });

  test("ignores replayed inputs", () => {
    const t = riggedBoard(Piece.I, 0);
    expect(t.step(5, TetrisKey.Drop).locked).toBe(true);
    expect(t.step(5, TetrisKey.Drop).locked).toBe(false);
  });

  test("the piece that clears the fourth line picks the gun", () => {
    const pieces = [Piece.I, Piece.T, Piece.J, Piece.L, Piece.S, Piece.Z, Piece.O] as const;
    expect(pieces.map(p => GUN_FOR_PIECE[p])).toEqual([Gun.I, Gun.T, Gun.JJ, Gun.JJ, Gun.S, Gun.S, Gun.Square]);
    for (const piece of pieces) {
      const t = riggedBoard(piece, 3);
      const r = t.step(1, TetrisKey.Drop);
      expect(r).toEqual({ locked: true, upgrade: GUN_FOR_PIECE[piece], piece });
      expect(t.lines).toBe(4);
    }
  });

  test("lines add up across clears; only crossing a multiple of four upgrades", () => {
    const t = riggedBoard(Piece.T, 2);
    expect(t.step(1, TetrisKey.Drop)).toEqual({ locked: true, upgrade: -1, piece: 0 });
    expect(t.lines).toBe(3);
    const u = riggedBoard(Piece.O, 7);
    expect(u.step(1, TetrisKey.Drop).upgrade).toBe(Gun.Square);
    expect(u.lines).toBe(8);
  });

  test("tops out when pieces reach the top", () => {
    const t = brimmingBoard();
    for (let seq = 1; seq <= 10 && !t.topOut; seq++) t.step(seq, TetrisKey.Drop);
    expect(t.topOut).toBe(true);
  });
});
