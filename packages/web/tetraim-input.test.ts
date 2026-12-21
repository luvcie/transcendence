import { expect, test } from "bun:test";
import { Button } from "@42tris/tetraim";
import { ArenaInput } from "./src/tetraim/input";

// ArenaInput also listens for the window losing focus.
(globalThis as { window?: unknown }).window ??= new EventTarget();

/** A document with the pointer locked on the canvas, and a way to send it mouse events. */
function lockedInput() {
  const doc = new EventTarget() as EventTarget & { pointerLockElement: unknown };
  const canvas = { ownerDocument: doc } as unknown as HTMLCanvasElement;
  doc.pointerLockElement = canvas;
  const input = new ArenaInput(canvas);
  const mouse = (type: "mousedown" | "mouseup") => doc.dispatchEvent(Object.assign(new Event(type), { button: 0 }));
  return { input, mouse };
}

test("a click released before its tick still lets the next click fire a semi-auto gun", () => {
  const { input, mouse } = lockedInput();
  input.automatic = false;
  // Click and release between two ticks: the tick still fires.
  mouse("mousedown"); mouse("mouseup");
  expect(input.buttons() & Button.Fire).toBe(Button.Fire);
  input.fired();
  expect(input.buttons() & Button.Fire).toBe(0);
  // The next click fires again.
  mouse("mousedown");
  expect(input.buttons() & Button.Fire).toBe(Button.Fire);
});

test("holding the trigger fires a semi-auto gun once", () => {
  const { input, mouse } = lockedInput();
  input.automatic = false;
  mouse("mousedown");
  expect(input.buttons() & Button.Fire).toBe(Button.Fire);
  input.fired();
  expect(input.buttons() & Button.Fire).toBe(0);
  expect(input.buttons() & Button.Fire).toBe(0);
  mouse("mouseup"); mouse("mousedown");
  expect(input.buttons() & Button.Fire).toBe(Button.Fire);
});
