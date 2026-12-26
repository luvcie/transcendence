import { expect, test } from "bun:test";
import { Game, Input } from "@42tris/core";
import { BoardShake } from "./src/board-shake";

test("hard drop shake scales with strength and decays to zero", () => {
  const game = new Game(1);
  const shake = new BoardShake();
  shake.observe(game, game, 0, 0, Input.HardDrop);
  expect(shake.offset(0, 100)).toBe(0);

  game.apply(Input.HardDrop, 20);
  shake.observe(game, game, 20, 0, Input.HardDrop);
  expect(shake.offset(20, 100)).toBe(6);
  expect(shake.offset(20, 50)).toBe(3);
  expect(shake.offset(20, 0)).toBe(0);
  expect(shake.offset(60, 100)).toBeLessThan(0);
  expect(Math.abs(shake.offset(60, 100))).toBeLessThan(3);
  expect(shake.offset(180, 100)).toBe(0);
});

test("newly visible garbage starts one upward shake even after the lock was observed", () => {
  const game = new Game(1);
  game.apply(Input.HardDrop, 20);
  const shake = new BoardShake();

  shake.observe(game, "round-one", 20, 0);
  shake.observe(game, "round-one", 30, 1);
  expect(shake.offset(30, 50)).toBe(-3);
  shake.observe(game, "round-one", 100, 1);
  expect(shake.offset(190, 50)).toBe(0);

  shake.observe(game, "round-two", 191, 1);
  expect(shake.offset(191, 50)).toBe(0);
});
