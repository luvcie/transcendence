import { expect, test } from "bun:test";
import { DEFAULT_HANDLING, Game, Input, Piece, ROWS, type PlacementSettlement } from "@42tris/core";
import { jstrisFrame, landingY, techminoFrame } from "./src/piece-effects";

test("jstris+ frames fade out on time, not on frame count", () => {
  expect(jstrisFrame(0)).toEqual({ flash: .5, trail: .3, trailSpread: 1, band: 1, bandParted: 0, shake: 1 });
  expect(jstrisFrame(70).flash).toBeCloseTo(.25);
  expect(jstrisFrame(140).flash).toBe(0);
  expect(jstrisFrame(140).band).toBe(0);
  expect(jstrisFrame(70).shake).toBeCloseTo(.75);
  expect(jstrisFrame(280).shake).toBe(0);
  expect(jstrisFrame(200).trail).toBeCloseTo(.15);
  expect(jstrisFrame(400).trail).toBe(0);
  // one 60 hz frame of jstris+ easing: 10% of the way each frame
  expect(jstrisFrame(1000 / 60).trailSpread).toBeCloseTo(.9);
  expect(jstrisFrame(1000 / 30).bandParted).toBeCloseTo(.19);
});

test("techmino frames follow its per second speeds", () => {
  const start = techminoFrame(0);
  expect([start.beam, start.beamWidth, start.wipe, start.clear, start.clearWidth]).toEqual([.6, 1, 0, 0, 0]);
  expect(techminoFrame((1000 / 9) / 2).beam).toBeCloseTo(.3);
  expect(techminoFrame((1000 / 9)).beamWidth).toBe(.5);
  expect(techminoFrame((1000 / 9)).beam).toBe(0);
  // the wipe peaks halfway, covering the whole cell
  const half = techminoFrame(125 / 2);
  expect([half.wipe, half.wipeFrom, half.wipeTo]).toEqual([1, 0, 1]);
  const late = techminoFrame(125 * .75);
  expect([late.wipe, late.wipeFrom, late.wipeTo]).toEqual([.5, .5, 1]);
  expect(techminoFrame(125).wipe).toBe(0);
  expect(techminoFrame(200 * .2).clear).toBeCloseTo(1);
  expect(techminoFrame(200 * .3).clearWidth).toBeCloseTo(1);
  expect(techminoFrame(200).clear).toBeCloseTo(0);
  // the field dips about 0.8 spring units after four frames, then settles
  expect(techminoFrame(3.5 * 1000 / 60).bounce).toBeCloseTo(.804, 3);
  expect(Math.abs(techminoFrame(400 - 1).bounce)).toBeLessThan(.02);
  expect(techminoFrame(400).bounce).toBe(0);
});

// the core reports where each piece really locked to its settlement callback
function recorded(holes: number[] = []) {
  const locks: PlacementSettlement[] = [];
  const game = new Game(7, 500, 5, DEFAULT_HANDLING, 0, placement => { locks.push(placement); return holes; });
  game.tick(0);
  const drop = (at: number) => {
    const y = landingY({ board: game.board.slice(), piece: game.piece, rot: game.rot, x: game.x, y: game.y });
    game.apply(Input.HardDrop, at);
    expect(y).toBe(locks.at(-1)!.y);
  };
  return { game, drop };
}

test("a piece lands where the core locks it, on an empty board and onto a stack", () => {
  const { game, drop } = recorded();
  for (let i = 0; i < 12; i++) {
    game.apply(i % 3 ? Input.LeftDown : Input.RightDown, 2 * i);
    game.apply(i % 3 ? Input.LeftUp : Input.RightUp, 2 * i);
    drop(2 * i + 1);
  }
  expect(game.topOut).toBe(false);
});

test("garbage that lifts the board after a lock does not move the landing", () => {
  const { game, drop } = recorded([0, 0]);
  for (let i = 0; i < 4; i++) drop(i);
  expect(game.board[(ROWS - 1) * 10 + 1]).not.toBe(0);
});

test("a piece that clears lines lands where the core locks it", () => {
  const { game, drop } = recorded();
  for (let y = ROWS - 4; y < ROWS; y++) game.board.fill(Piece.L, y * 10, y * 10 + 9);
  Object.assign(game, { piece: Piece.I, rot: 1, x: 7, y: 18 });
  drop(100);
  expect(game.lastClear!.rows).toHaveLength(4);
});
