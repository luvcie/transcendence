import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_HANDLING, Input } from "@42tris/core";
import { mountGameplayInput } from "./src/gameplay-input";
import { DEFAULT_KEYBINDS } from "./src/keybinds";
import { createHomePreferences, type HomeOptions } from "./src/home-contract";
import { SprintCountdown } from "./src/sprint-training";
import { startSprintRecording } from "./src/sprint-recording";

test("the static home host is empty and mode card styles have no animation", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  expect(html).toMatch(/<div id="home-view" hidden>\s*<\/div>/);
  expect(html).not.toMatch(/\.mode-card[^{}]*\{[^}]*(?:transition|animation|transform):/);
});

test("home preferences read and persist each option independently", () => {
  const values = new Map([
    ["42tris.sprint.resetOnFinesseFault", "true"],
    ["42tris.sprint.soundOnFinesseFault", "1"],
    ["42tris.zen.soundOnFinesseFault", "true"],
  ]);
  const storage = () => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  });
  const preferences = createHomePreferences(storage);
  expect(preferences.getSnapshot()).toEqual({
    sprint: { resetOnFinesseFault: true, soundOnFinesseFault: false },
    zen: { soundOnFinesseFault: true },
  });

  preferences.setOption({ mode: "sprint", option: "soundOnFinesseFault", checked: true });
  preferences.setOption({ mode: "zen", option: "soundOnFinesseFault", checked: false });
  expect(values.get("42tris.sprint.resetOnFinesseFault")).toBe("true");
  expect(values.get("42tris.sprint.soundOnFinesseFault")).toBe("true");
  expect(values.get("42tris.zen.soundOnFinesseFault")).toBe("false");
  expect(createHomePreferences(storage).getSnapshot()).toEqual(preferences.getSnapshot());
});

test("home preferences publish changes with blocked storage until unsubscribed", () => {
  const preferences = createHomePreferences(() => { throw new Error("blocked"); });
  const snapshots: HomeOptions[] = [];
  const unsubscribe = preferences.subscribe(snapshot => snapshots.push(snapshot));
  expect(preferences.getSnapshot()).toEqual({
    sprint: { resetOnFinesseFault: false, soundOnFinesseFault: false },
    zen: { soundOnFinesseFault: false },
  });
  expect(snapshots).toHaveLength(0);

  const change = { mode: "sprint", option: "resetOnFinesseFault", checked: true } as const;
  preferences.setOption(change);
  preferences.setOption(change);
  expect(snapshots).toEqual([preferences.getSnapshot()]);
  expect(preferences.getSnapshot().sprint.resetOnFinesseFault).toBe(true);

  unsubscribe();
  preferences.setOption({ ...change, checked: false });
  expect(preferences.getSnapshot().sprint.resetOnFinesseFault).toBe(false);
  expect(snapshots).toHaveLength(1);
  expect(snapshots[0].sprint.resetOnFinesseFault).toBe(true);
});

test("countdown follows the frame clock and cancellation is final", () => {
  const countdown = new SprintCountdown();
  countdown.begin(100);
  expect([100, 1099, 1100, 2100, 3100, 3349, 3350].map(now => countdown.label(now)))
    .toEqual(["3", "3", "2", "1", "GO", "GO", null]);
  expect(countdown.active).toBe(false);
  countdown.begin(5000);
  countdown.cancel();
  expect(countdown.label(6000)).toBeNull();
});

test("countdown blocks presses and cannot carry held keys into the new attempt", () => {
  const target = new EventTarget();
  const pressed = new Map();
  const inputs: number[] = [];
  let blocked = false;
  const unmount = mountGameplayInput(target, {
    bindings: structuredClone(DEFAULT_KEYBINDS), pressed, editable: () => false, blocked: () => blocked,
    settingsOpen: () => false, starting: () => false, menu() {}, undo() {}, restart() {}, lateRelease() {},
    input: input => inputs.push(input),
  });
  const key = (type: string, repeat = false) => target.dispatchEvent(Object.assign(new Event(type), { key: "ArrowLeft", code: "ArrowLeft", repeat }));
  key("keydown");
  pressed.clear(); blocked = true;
  key("keyup"); key("keydown"); key("keydown", true);
  blocked = false;
  key("keydown", true); key("keyup");
  expect(inputs).toEqual([Input.LeftDown]);
  key("keydown");
  expect(inputs).toEqual([Input.LeftDown, Input.LeftDown]);
  unmount();
});

test("fresh recording stays at zero until the first post-countdown input", () => {
  const recorder = startSprintRecording(33, 100, DEFAULT_HANDLING, true);
  recorder.tick(3350);
  expect(recorder.started).toBe(false);
  expect(recorder.elapsedMs).toBe(0);
  recorder.apply(Input.LeftUp, 3500);
  expect(recorder.started).toBe(false);
  recorder.apply(Input.RotateCw, 3600);
  expect(recorder.elapsedMs).toBe(0);
  recorder.tick(3700);
  expect(recorder.elapsedMs).toBe(100);
});

test("consecutive real finesse faults start exactly one fresh attempt each", async () => {
  const countdown = new SprintCountdown();
  let now = 0;
  let seed = 108;
  let recorder = startSprintRecording(seed, now, DEFAULT_HANDLING, true);
  let resets = 0;
  const reset = () => {
    resets++;
    recorder = startSprintRecording(++seed, now, DEFAULT_HANDLING, true);
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = recorder;
    const previousQueue = [...failed.game.previews];
    for (const input of [Input.LeftDown, Input.LeftUp, Input.RightDown, Input.RightUp, Input.HardDrop]) failed.apply(input, ++now);
    expect(failed.game.finesse.faults).toBe(1);
    expect(countdown.restartOnFault(failed.game.finesse.faults, reset, () => now)).toBe(true);
    expect(countdown.restartOnFault(failed.game.finesse.faults, reset, () => now)).toBe(false);
    expect(resets).toBe(attempt + 1);
    expect(await failed.completion).toBeNull();
    expect(recorder.game.board.every(cell => cell === 0)).toBe(true);
    expect(recorder.game.held).toBeNull();
    expect(recorder.game.stats.lines).toBe(0);
    expect(recorder.game.finesse.faults).toBe(0);
    expect(recorder.elapsedMs).toBe(0);
    expect([...recorder.game.previews]).not.toEqual(previousQueue);
    now += 3250;
    expect(countdown.label(now)).toBeNull();
  }
});
