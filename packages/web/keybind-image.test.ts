import { expect, test } from "bun:test";
import { imageKeyLabel, keyboardLayout, keyboards, playKeySound, toggleHighlight } from "./src/keybind-image";
import { keymaps } from "./src/keybind-keymaps";
import { ASHLEY_KEYBINDS, DEFAULT_KEYBINDS } from "./src/keybinds";

test("all keyboard layouts have the expected key counts and no overlapping keys", () => {
  expect(new Set(keyboards.map(board => board.name)).size).toBe(22);
  expect(keyboards.map(board => board.keys.length)).toEqual([104, 99, 99, 87, 84, 68, 61, 60, 48, 60, 87, 60, 84, 78, 78, 52, 52, 72, 76, 42, 86, 68]);
  for (const board of keyboards) {
    const keys = keyboardLayout(DEFAULT_KEYBINDS, board);
    expect(keys.every(k => k.width > 0 && k.height > 0 && k.x >= 0 && k.y >= 0)).toBe(true);
    // two oriented rectangles overlap only if they overlap on all four axes.
    expect(keys.some((a, i) => keys.slice(i + 1).some(b => {
      const dx = a.x - b.x + (a.width - b.width) / 2;
      const dy = a.y - b.y + (a.height - b.height) / 2;
      return [a.angle, b.angle, a.angle + Math.PI / 2, b.angle + Math.PI / 2].every(axis => {
        const radius = (k: typeof a) => (Math.abs(Math.cos(axis - k.angle)) * k.width
          + Math.abs(Math.sin(axis - k.angle)) * k.height) / 2;
        return Math.abs(dx * Math.cos(axis) + dy * Math.sin(axis)) < radius(a) + radius(b);
      });
    }))).toBe(false);
  }
});

test("compact keyboards use their actual navigation, arrow and number keys", () => {
  const keys = (name: string) => keyboards.find(k => k.name.startsWith(name))!.keys;
  expect(keys("1800").find(k => k.key === "+")?.height).toBe(1);
  expect(keys("95%").find(k => k.key === "+")?.height).toBe(2);
  expect(keys("75%").some(k => k.key === "f12")).toBe(true);
  expect(keys("65%").some(k => k.key === "f12")).toBe(false);
  expect(keys("65%").some(k => k.key === "arrowup")).toBe(true);
  expect(keys("60%").some(k => k.key.startsWith("arrow"))).toBe(false);
  expect(keys("40%").some(k => k.key === "1")).toBe(false);
  expect(keys("Split").filter(k => k.key === " ").map(k => k.x)).toEqual([5, 9]);
  expect(keys("ThinkPad").find(k => k.key === "pageup")?.height).toBeCloseTo(2 / 3);
  expect(keys("MacBook").find(k => k.key === "arrowleft")?.height).toBe(0.5);
  expect(keys("Framework").find(k => k.key === "arrowleft")?.height).toBe(1);
});

test("keymaps cover the main block and preserve each board's number pad", () => {
  const positions = [...keymaps[0].legends.keys()].sort();
  expect(positions).toHaveLength(45);
  for (const map of keymaps) {
    const expected = map.name === "Ergo-L" ? positions.map(k => k === ";" ? "dead" : k).sort() : positions;
    expect([...map.legends.values()].sort()).toEqual(expected);
    for (const board of keyboards.slice(0, 3)) {
      const start = board.keys.findIndex(k => k.key === "numlock");
      expect(start).toBeGreaterThan(0);
      expect(keyboardLayout(DEFAULT_KEYBINDS, board, map).slice(start)).toEqual(keyboardLayout(DEFAULT_KEYBINDS, board).slice(start));
    }
  }
});

test("Dvorak moves labels and actions together on every keyboard", () => {
  const dvorak = keymaps.find(m => m.name === "Dvorak")!;
  for (const board of keyboards) {
    const keys = keyboardLayout(DEFAULT_KEYBINDS, board, dvorak);
    const at = (position: string) => keys[board.keys.findIndex(k => k.key === position)];
    expect(at("o")).toMatchObject({ key: "r", label: "R", action: "restart" });
    expect(at("b")).toMatchObject({ key: "x", label: "X", action: "clockwise" });
    expect(at("q")).toMatchObject({ key: "'", label: "'" });
    expect(at("r").action).toBeUndefined();
  }
});

test("Ergo-L separates its accent key from multiply and moves letters and punctuation", () => {
  const ergol = keymaps.find(m => m.name === "Ergo-L")!;
  const bindings = structuredClone(DEFAULT_KEYBINDS);
  bindings.hold = ["*", "-"];
  for (const board of keyboards) {
    const keys = keyboardLayout(bindings, board, ergol);
    const at = (position: string) => keys[board.keys.findIndex(k => k.key === position)];
    expect(at("o")).toMatchObject({ key: "dead", label: "★", action: undefined });
    expect(at("j")).toMatchObject({ key: "r", label: "R", action: "restart" });
    expect(at("c")).toMatchObject({ key: "-", label: "-", action: "hold" });
  }
  const full = keyboardLayout(bindings, keyboards[0], ergol);
  expect(full.filter(k => k.action === "hold").map(k => k.label)).toEqual(["-", "*", "-"]);
});

test("keyboard feedback follows live sound volume and plays one clip per toggle", () => {
  const urls: string[] = [];
  const player = { volume: 0, preview: async (clips: { url: string }[]) => { urls.push(...clips.map(c => c.url)); } };
  playKeySound(player);
  expect(urls).toEqual([]);
  player.volume = 0.6;
  playKeySound(player);
  player.volume = 0;
  playKeySound(player);
  expect(urls).toHaveLength(1);
  expect(urls[0]).toContain("thock.mp3");
});

test("both rotation aliases and both Shift keys are highlighted", () => {
  const keys = keyboardLayout(DEFAULT_KEYBINDS);
  expect(keys.filter(key => key.action === "clockwise").map(key => key.label)).toEqual(["X", "↑"]);
  expect(keys.filter(key => key.action === "hold").map(key => key.label)).toEqual(["Shift", "Shift"]);
  expect(keys.find(key => key.label === "Space")?.action).toBe("hardDrop");
});

test("the image follows presets and cleared slots without adding nonphysical keys", () => {
  const bindings = structuredClone(ASHLEY_KEYBINDS);
  bindings.hold = ["", ";"];
  bindings.left = ["7", "é"];
  const keys = keyboardLayout(bindings, keyboards[0]);
  expect(keys.filter(key => key.action === "hold").map(key => key.label)).toEqual([";"]);
  expect(keys.find(key => key.label === "Backspace")?.action).toBe("restart");
  expect(keys.find(key => key.label === "Space")?.action).toBe("softDrop");
  expect(keys.filter(key => key.action === "left").map(key => key.label)).toEqual(["7", "7"]);
  expect(keys).toHaveLength(104);
});

test("image labels keep symbols and abbreviate navigation and media keys", () => {
  expect(["", " ", "control", "arrowright", "/", "f12", "pagedown", "printscreen", "audiovolumeup"].map(imageKeyLabel))
    .toEqual(["Unbound", "Space", "Ctrl", "→", "/", "F12", "PgDn", "PrtSc", "Vol+"]);
});

test("clicks toggle only the selected Alt and ignore gaps and unbound keys", () => {
  const bindings = { ...DEFAULT_KEYBINDS, counterclockwise: ["alt", ""] as [string, string] };
  const layout = keyboardLayout(bindings);
  const [left, right] = layout.filter(k => k.key === "alt");
  expect(toggleHighlight(layout, right.x + 10, right.y + 10)).toBe(true);
  expect(right.hidden).toBe(true);
  expect(left.hidden).toBe(false);
  expect(toggleHighlight(layout, right.x - 1, right.y + 10)).toBe(false);
  const unbound = layout.find(k => k.key === "f1")!;
  expect(toggleHighlight(layout, unbound.x + 10, unbound.y + 10)).toBe(false);
  expect(keyboardLayout(bindings).some(k => k.hidden)).toBe(false);
  toggleHighlight(layout, right.x + 10, right.y + 10);
  expect(right.hidden).toBe(false);
});

test("the Navigator keeps Voyager keys, and split boards keep their physical thumb clusters", () => {
  const board = (name: string) => keyboards.find(k => k.name.startsWith(name))!;
  const voyager = board("ZSA Voyager");
  const navigator = board("ZSA Voyager +");
  expect(navigator.keys).toEqual(voyager.keys);
  expect(navigator.trackball).toBeDefined();
  expect(voyager.keys.filter(k => k.angle).map(k => k.angle)).toEqual([28.57, -28.57, 28.57, -28.57]);
  expect(board("ZSA Moonlander").keys.filter(k => k.angle)).toHaveLength(8);
  expect(board("ErgoDox").keys.filter(k => k.angle)).toHaveLength(12);
  expect(board("Corne").keys.find(k => k.key === " ")?.angle).toBe(30);
  expect(board("Kinesis").keys.filter(k => k.key === "\\")).toHaveLength(2);
  expect(board("Dygma").keys.filter(k => k.key === " ").map(k => k.width)).toEqual([1.75, 1.5, 1.25, 1.75]);
});

test("rotated thumbs and tapered caps use their visible outlines for clicks", () => {
  const corne = keyboardLayout(DEFAULT_KEYBINDS, keyboards.find(k => k.name.startsWith("Corne")));
  const space = corne.find(k => k.key === " ")!;
  expect(toggleHighlight(corne, space.x + 1, space.y + 1)).toBe(false);
  expect(toggleHighlight(corne, space.x - 4, space.y + space.height * 0.75)).toBe(true);
  expect(space.hidden).toBe(true);
  const raise = keyboardLayout(ASHLEY_KEYBINDS, keyboards.find(k => k.name.startsWith("Dygma")));
  const backspace = raise.find(k => k.key === "backspace" && k.outline)!;
  expect(toggleHighlight(raise, backspace.x + 5, backspace.y + 40)).toBe(false);
  expect(toggleHighlight(raise, backspace.x + 45, backspace.y + 25)).toBe(true);
});
