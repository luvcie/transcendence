import { expect, spyOn, test } from "bun:test";
import { Button, TetrisKey } from "@42tris/tetraim";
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

/** Sends a key press and release. */
const key = (doc: EventTarget, code: string) => {
  doc.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code, repeat: false }));
  doc.dispatchEvent(Object.assign(new Event("keyup"), { code }));
};

test("Tab locks the movement keys onto the tetris board until it is pressed again", () => {
  const doc = new EventTarget() as EventTarget & { pointerLockElement: unknown };
  const canvas = { ownerDocument: doc } as unknown as HTMLCanvasElement;
  const input = new ArenaInput(canvas);
  const hold = (code: string) => doc.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code, repeat: false }));
  const lift = (code: string) => doc.dispatchEvent(Object.assign(new Event("keyup"), { code }));

  key(doc, "Tab");
  expect(input.tetrisMode).toBe(true);
  expect(input.playingTetris).toBe(true);
  // A held "A" now moves the piece left instead of the player.
  hold("KeyA");
  input.tetrisKeys();
  expect(input.buttons() & Button.Left).toBe(0);
  expect(input.tetrisKeys() & TetrisKey.Left).toBe(TetrisKey.Left);
  lift("KeyA");
  // Pressing W rotates once, like with right click held.
  key(doc, "KeyW");
  expect(input.tetrisKeys() & TetrisKey.Rotate).toBe(TetrisKey.Rotate);

  // Tab again: back to moving.
  key(doc, "Tab");
  expect(input.tetrisMode).toBe(false);
  hold("KeyA");
  expect(input.buttons() & Button.Left).toBe(Button.Left);
  expect(input.tetrisKeys() & TetrisKey.Left).toBe(0);
});

test("pointer lock settle window uses performance.now so negative Wayland event timestamps still turn the camera", () => {
  let now = 5000;
  const nowSpy = spyOn(performance, "now").mockImplementation(() => now);
  try {
    const doc = new EventTarget() as EventTarget & { pointerLockElement: unknown };
    const canvas = { ownerDocument: doc } as unknown as HTMLCanvasElement;
    doc.pointerLockElement = canvas;
    const input = new ArenaInput(canvas);

    doc.dispatchEvent(new Event("pointerlockchange"));

    // Within 100 ms settle window: ignored.
    now = 5050;
    const early = Object.assign(new Event("mousemove"), { movementX: 100, movementY: 0 });
    Object.defineProperty(early, "timeStamp", { value: -2_000_000_000 });
    doc.dispatchEvent(early);
    expect(input.yaw).toBe(0);

    // After 100 ms settle window, even with a huge negative Gecko Wayland timeStamp: turns normally.
    now = 5100;
    const after = Object.assign(new Event("mousemove"), { movementX: 100, movementY: -50 });
    Object.defineProperty(after, "timeStamp", { value: -2_000_000_000 });
    doc.dispatchEvent(after);
    expect(input.yaw).toBeCloseTo(100 * input.sensitivity);
    expect(input.pitch).toBeCloseTo(50 * input.sensitivity);
  } finally {
    nowSpy.mockRestore();
  }
});

test("lock caches unadjustedMovement non-support and does not retry on NotAllowedError", async () => {
  const doc = new EventTarget() as EventTarget & { pointerLockElement: unknown };
  const calls: (PointerLockOptions | undefined)[] = [];
  const canvas = {
    ownerDocument: doc,
    async requestPointerLock(opts?: PointerLockOptions) {
      calls.push(opts);
      if (opts?.unadjustedMovement) throw new DOMException("unsupported", "NotSupportedError");
    },
  } as unknown as HTMLCanvasElement;
  const input = new ArenaInput(canvas);

  await input.lock();
  expect(calls).toEqual([{ unadjustedMovement: true }, undefined]);

  // Subsequent locks skip the unsupported option directly.
  await input.lock();
  expect(calls).toEqual([{ unadjustedMovement: true }, undefined, undefined]);

  // A transient NotAllowedError neither disables rawMouse nor double-requests.
  const deniedCalls: (PointerLockOptions | undefined)[] = [];
  let shouldDeny = true;
  const deniedCanvas = {
    ownerDocument: doc,
    async requestPointerLock(opts?: PointerLockOptions) {
      deniedCalls.push(opts);
      if (shouldDeny) throw new DOMException("user gesture required", "NotAllowedError");
    },
  } as unknown as HTMLCanvasElement;
  const deniedInput = new ArenaInput(deniedCanvas);
  await deniedInput.lock();
  expect(deniedCalls).toEqual([{ unadjustedMovement: true }]);

  shouldDeny = false;
  await deniedInput.lock();
  expect(deniedCalls).toEqual([{ unadjustedMovement: true }, { unadjustedMovement: true }]);
});
