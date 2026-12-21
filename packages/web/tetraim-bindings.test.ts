import { describe, expect, test } from "bun:test";
import { Button, TetrisKey } from "@42tris/tetraim";
import { DEFAULT_BINDINGS, keyMaps, keyName, keysLabel, normalizeBindings, rebind } from "./src/tetraim/bindings";

describe("tetraim key bindings", () => {
  test("defaults give the usual tables", () => {
    const m = keyMaps(DEFAULT_BINDINGS);
    expect(m.move.KeyW).toBe(Button.Forward);
    expect(m.move.ShiftRight).toBe(Button.Sprint);
    expect(m.tetrisHeld.KeyA).toBe(TetrisKey.Left);
    expect(m.tetrisPress.Space).toBe(TetrisKey.Drop);
    expect(m.pieceHeld.ArrowDown).toBe(TetrisKey.SoftDrop);
    expect(m.piecePress.ControlLeft).toBe(TetrisKey.Drop);
  });

  test("counterclockwise, 180 and hold start unassigned and work once bound", () => {
    for (const action of ["rotateCcw", "rotate180", "hold"] as const) {
      expect(DEFAULT_BINDINGS[action]).toEqual([]);
      expect(keysLabel(DEFAULT_BINDINGS, action)).toBe("—");
    }
    const b = rebind(rebind(rebind(DEFAULT_BINDINGS, "rotateCcw", "KeyZ"), "rotate180", "KeyX"), "hold", "KeyC");
    const m = keyMaps(b);
    expect(m.piecePress.KeyZ).toBe(TetrisKey.RotateCcw);
    expect(m.piecePress.KeyX).toBe(TetrisKey.Rotate180);
    expect(m.piecePress.KeyC).toBe(TetrisKey.Hold);
    // Bindings saved before these existed load with them unassigned.
    expect(normalizeBindings({ jump: ["KeyF"] }).hold).toEqual([]);
  });

  test("rebinding a key takes it from whatever had it, and right click follows the move keys", () => {
    const b = rebind(DEFAULT_BINDINGS, "forward", "KeyI");
    expect(b.forward).toEqual(["KeyI"]);
    const c = rebind(b, "jump", "KeyI");
    expect(c.jump).toEqual(["KeyI"]);
    expect(c.forward).toEqual([]);
    const m = keyMaps(rebind(DEFAULT_BINDINGS, "left", "KeyJ"));
    expect(m.move.KeyJ).toBe(Button.Left);
    expect(m.tetrisHeld.KeyJ).toBe(TetrisKey.Left);
    expect(m.move.KeyA).toBeUndefined();
    expect(DEFAULT_BINDINGS.forward).toEqual(["KeyW"]);
  });

  test("saved bindings are merged over the defaults, garbage ignored", () => {
    const b = normalizeBindings({ jump: ["KeyF"], rotate: "nope", left: [3], made_up: ["KeyQ"] });
    expect(b.jump).toEqual(["KeyF"]);
    expect(b.rotate).toEqual(DEFAULT_BINDINGS.rotate);
    expect(b.left).toEqual(DEFAULT_BINDINGS.left);
    expect(normalizeBindings("x")).toEqual(DEFAULT_BINDINGS);
  });

  test("key names", () => {
    expect(keyName("KeyQ")).toBe("Q");
    expect(keyName("ArrowUp")).toBe("↑");
    expect(keyName("Digit4")).toBe("4");
    expect(keysLabel(DEFAULT_BINDINGS, "sprint")).toBe("Shift / Right Shift");
  });
});
