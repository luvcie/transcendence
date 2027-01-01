import { expect, mock, test } from "bun:test";
import { COLS, DEFAULT_HANDLING, Game, Input, MINOS, Piece, ROWS, SPAWN_Y, spawnX, type PieceId } from "@42tris/core";
import { createMarathonPps } from "./src/marathon-pps";
import { BoardShake } from "./src/board-shake";
import { SprintRecorder, verifySprintReplayExecution } from "@42tris/replay";
import { Singleplayer, SINGLEPLAYER_MODES, ICE_ROW_MAX_HP, formatTime, finesseSummary } from "./src/singleplayer";
import { bindGameStats, snapshotDisplay } from "./src/game-display";
import { GameSounds } from "./src/game-sounds";
import { SprintPlayback } from "./src/sprint-playback";
import { createHomePreferences } from "./src/home-contract";
import { sprintRecordingFor, startSprintRecording } from "./src/sprint-recording";
import { fitCanvas, pixelRatio } from "./src/canvas-resolution";
import * as domUpdate from "./src/dom-update";
import { ACTIONS } from "./src/keybinds";
import { FakeDocument } from "./test-dom";
import { NetHarness } from "./netplay-harness";

const source = await Bun.file(new URL("./src/main.ts", import.meta.url)).text();
// Exercise the production functions without starting the app's audio, network or RAF loop.
function appFunction<Args extends unknown[] = number[]>(name: string, next: string, context: Record<string, unknown>) {
  const declaration = source.indexOf(`function ${name}(`);
  const start = source.lastIndexOf("\n", declaration) + 1;
  const body = source.slice(start, source.indexOf(next, declaration));
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(body);
  return new Function("context", `with (context) { ${js}; return ${name}; }`)(context) as (...args: Args) => void;
}

function harness(mode: "zen" | "sprint" | "marathon" = "sprint") {
  const document = Object.assign(new FakeDocument(), { hasFocus: () => true });
  let writes = 0;
  const node = (id: string) => document.querySelector(`#${id}`);
  const names = {
    sprintClock: "sprint-clock", clockLabel: "clock-label", elapsedTime: "elapsed-time",
    zenStatus: "zen-status", resultPanel: "sprint-result", resultModeLabel: "result-mode-label", watchReplayButton: "watch-replay-button",
    navSettingsButton: "nav-settings-button", canvas: "board", holdCanvas: "hold-preview", nextCanvas: "next-preview",
    status: "status", countdownOverlay: "sprint-countdown",
    settingsDialog: "settings-dialog", pauseDialog: "pause-dialog", accountDialog: "account-dialog",
    localMeter: "[data-local-meter]", marathonHud: "marathon-hud",
    marathonLevelEl: "marathon-level", marathonStageEl: "marathon-stage", marathonGravityEl: "marathon-gravity",
    marathonFrostWrap: "marathon-frost-wrap", marathonFrostEl: "marathon-frost", marathonIceWrap: "marathon-ice-wrap", marathonIceEl: "marathon-ice",
    marathonCallout: "marathon-callout",
    marathonPpsEl: "marathon-pps", marathonDistanceWrap: "marathon-distance-wrap", marathonDistanceEl: "marathon-distance",
  };
  const solo = new Singleplayer(mode, 108, 0);
  const pressed = new Map();
  const context = {
    ...domUpdate, document, solo: solo as Singleplayer | SprintRecorder | null, display: solo.game,
    playback: null as SprintPlayback | null, online: null as Record<string, unknown> | null,
    openingPlayback: false, SINGLEPLAYER_MODES, ICE_ROW_MAX_HP, snapshotDisplay, formatTime, finesseSummary, ROWS, LETTERS: "_ZLOSIJT", SprintRecorder, sprintRecordingFor,
    renderStats: bindGameStats(document as unknown as Document),
    pressed, inputMount: { clear: () => pressed.clear(), setTouchBlocked() {} },
    touchControls: {
      undoCount: null as number | null, setUndoCount(count: number | null) { this.undoCount = count; },
      restart: Object.assign(node("touch-restart"), { hidden: true }),
    },
    coarsePointer: { matches: false }, phonePortrait: { matches: false }, reducedMotion: { matches: false },
    boardShake: new BoardShake(), boardShakeSettings: { strength: () => 50 },
    practice: undefined, marathonPps: createMarathonPps(), backgrounds: { discover() {} },
    marathonScene: { reset() {}, advance() {} },
    holdExit: { cancel() {} }, volumeOverlay: { hide() {} },
    music: { prepare: mock((_mode: string) => {}), setPlaying: mock((_playing: boolean) => {}) },
    nowPlaying: { setActive: mock((_playing: boolean) => {}) },
    activePlayback: () => null,
    atHome: false, competitivePlayback: null, countdown: { active: false, label: () => null },
    holdCtx: node("hold-preview").context, nextCtx: node("next-preview").context,
    ctx: node("board").context, skins: { loaded: undefined }, showGhost: true,
    fitCanvas, pixelRatio, drawPiecePreview() {}, drawBoard() {}, renderOnlineWaiting: () => false,
    lastFrameAt: null, frameId: 0, requestAnimationFrame: () => 1,
    replayControls: { flushSeek() {} }, guestName: { update() {} },
    gameSounds: { garbageCount: 0, observe() {} }, observeSoloSounds() {}, restartOnFinesseFault() {},
    syncPlaybackControls() {}, onlineGameIdentity: () => "checkpoint",
    ...Object.fromEntries(Object.entries(names).map(([name, id]) => [name, id.startsWith("[") ? document.querySelector(id) : node(id)])),
  };
  node("sprint-result").hidden = true;
  node("marathon-hud").hidden = true;
  node("marathon-callout").hidden = true;
  node("marathon-frost-wrap").hidden = true;
  node("marathon-ice-wrap").hidden = true;
  node("clock-label").textContent = "Sprint";
  node("result-mode-label").textContent = "Sprint 40L";
  const meter = document.querySelector("[data-local-meter]");
  meter.hidden = true;
  meter.setAttribute("aria-valuenow", "0");
  const styleValues = new Map<string, string>();
  const trackedStyle = (values = new Map<string, string>()) => ({
    getPropertyValue: (name: string) => values.get(name) ?? "",
    setProperty(name: string, value: string) { writes++; values.set(name, value); },
  });
  Object.assign(node("game-view"), { style: trackedStyle(styleValues) });
  Object.assign(node("board"), { parentElement: { style: trackedStyle() } });
  for (const id of [...Object.values(names), "sprint-result-title", "result-time", "result-lines", "result-pieces", "result-finesse"]) {
    const element = id.startsWith("[") ? document.querySelector(id) : node(id);
    for (const key of ["textContent", "hidden", "disabled"] as const) {
      let value = element[key];
      Object.defineProperty(element, key, { get: () => value, set(next) { writes++; value = next; } });
    }
    const setAttribute = element.setAttribute.bind(element);
    element.setAttribute = (name, value) => { writes++; setAttribute(name, value); };
    const removeAttribute = element.removeAttribute.bind(element);
    element.removeAttribute = name => { writes++; removeAttribute(name); };
  }
  const refresh = appFunction("refreshHud", "\nfunction applyInput", context);
  const render = appFunction("render", "\nfunction toggleMenu", context);
  const syncMusic = appFunction("syncMusic", "\nfunction releaseSoloControls", context);
  const gameplayActive = appFunction("gameplayActive", "\nconst volumeOverlay", context);
  const observeGame = appFunction("observeGame", "\nfunction observeSoloSounds", context);
  Object.assign(context, { refreshHud: refresh, render, syncMusic, gameplayActive, observeGame, musicActive: false });
  const frame = appFunction("frame", "\nlet frameId", context);
  return { context, node, refresh, render, frame, syncMusic, styleValues, writes: () => writes };
}

test.each(["zen", "sprint"] as const)("%s music requires visible, focused solo or multiplayer gameplay with no dialog or replay", mode => {
  const { context, node, syncMusic } = harness(mode);
  const check = (playing: boolean) => {
    syncMusic();
    expect(context.music.setPlaying).toHaveBeenLastCalledWith(playing);
    expect(context.nowPlaying.setActive).toHaveBeenLastCalledWith(playing);
  };
  check(true);
  for (const id of ["settings-dialog", "account-dialog", "pause-dialog", "abandon-dialog"]) {
    node(id).open = true;
    check(false);
    node(id).open = false;
  }
  context.document.hidden = true;
  check(false);
  context.document.hidden = false;
  context.document.hasFocus = () => false;
  check(false);
  context.document.hasFocus = () => true;
  context.countdown.active = true;
  check(false);
  context.countdown.active = false;
  check(true);
  context.atHome = true;
  check(false);
  context.atHome = false;
  context.online = { session: { canPlay: true } };
  check(true);
  context.online = { session: { canPlay: false } };
  check(false);
  context.online = null;
  Object.assign(context, { activePlayback: () => ({}) });
  check(false);
});

test("unchanged HUD and preview values perform no writes, including after external DOM changes", () => {
  const h = harness();
  h.refresh(); h.render();
  const before = h.writes();
  for (let i = 0; i < 10; i++) { h.refresh(); h.render(); }
  expect(h.writes()).toBe(before);
  h.node("line-count").textContent = "stale";
  h.node("b2b-count").setAttribute("title", "stale");
  h.node("sprint-clock").hidden = true;
  h.refresh();
  expect(h.node("line-count").textContent).toBe("0 / 40");
  expect(h.node("b2b-count").getAttribute("title")).toBe("Clear a Quad, spin or all clear to start B2B.");
  expect(h.node("sprint-clock").hidden).toBe(false);
});

test("local touch undo is available in Zen and hidden in Sprint", () => {
  const sprint = harness("sprint");
  sprint.refresh();
  expect(sprint.context.touchControls.undoCount).toBeNull();
  const zen = harness("zen");
  zen.refresh();
  expect(zen.context.touchControls.undoCount).toBe(0);
  zen.context.solo!.tick(250);
  zen.context.solo!.apply(Input.HardDrop, 251);
  zen.refresh();
  expect(zen.context.touchControls.undoCount).toBe(1);
});

test("online touch undo is only shown to a player in phone portrait practice", () => {
  const h = harness();
  const practice = new NetHarness();
  practice.startMatch({ mode: "practice" });
  const session = practice.a.session;
  h.context.online = { session };
  h.context.coarsePointer.matches = true;
  h.render();
  expect(h.context.touchControls.undoCount).toBeNull();
  h.context.phonePortrait.matches = true;
  h.render();
  expect(h.context.touchControls.undoCount).toBe(1);

  session.practice("practiceUndo");
  expect(session.canPlay).toBe(false);
  h.render();
  expect(h.context.touchControls.undoCount).toBe(1);
  practice.runUntil(() => session.canPlay);

  const room = session.room!;
  session.room = { ...room, phase: "paused" };
  h.render();
  expect(h.context.touchControls.undoCount).toBeNull();

  session.room = room;
  session.playerId = "spectator";
  h.render();
  expect(h.context.touchControls.undoCount).toBeNull();
  session.playerId = practice.aCheckpoint!.state!.roster[0];

  Object.assign(h.context, { competitivePlayback: {} });
  h.render();
  expect(h.context.touchControls.undoCount).toBeNull();
  Object.assign(h.context, { competitivePlayback: null });

  const competitive = new NetHarness();
  competitive.startMatch();
  h.context.online = { session: competitive.a.session };
  h.render();
  expect(h.context.touchControls.undoCount).toBeNull();
});

test("touch restart is visible in solo and online practice but hidden in competitive matches", () => {
  const h = harness();
  h.render();
  expect(h.context.touchControls.restart.hidden).toBe(false);
  const options = { mode: "competitive" };
  h.context.online = { session: { room: { options }, canPlay: true } };
  h.render();
  expect(h.context.touchControls.restart.hidden).toBe(true);
  options.mode = "practice";
  h.render();
  expect(h.context.touchControls.restart.hidden).toBe(false);
});

test("mutable clear statistics, the B2B value and its Surge art, and attack labels update immediately", () => {
  const h = harness();
  h.refresh();
  const game = { ...snapshotDisplay(h.context.display.saveState()), stats: { ...h.context.display.stats } };
  Object.assign(h.context, { display: game });
  Object.assign(game, { stats: { ...game.stats, lines: 4, combo: 2, chainLength: 1, b2b: 0, surge: 0 } });
  h.refresh();
  expect(h.node("line-count").textContent).toBe("4 / 40");
  expect(h.node("combo-count").textContent).toBe("2");
  expect(h.node("b2b-count").textContent).toBe("Ready");
  expect(h.node("b2b-count").getAttribute("title")).toBe("Chain started. The next qualifying clear earns the B2B bonus.");
  expect(h.node("b2b-value").getAttribute("data-charged")).toBeNull();
  Object.assign(game, { stats: { ...game.stats, chainLength: 3, b2b: 2 } });
  Object.assign(game, { lastClear: { rows: [38, 39], spin: "mini", piece: Piece.T, allClear: true, attacks: [{ lines: 3 }, { lines: 2 }] } });
  h.refresh();
  expect(h.node("b2b-count").textContent).toBe("×2");
  expect(h.node("b2b-count").getAttribute("title")).toBe("2 back-to-back clears.");
  expect(h.node("b2b-value").getAttribute("data-charged")).toBeNull();
  expect(h.node("clear-label").textContent).toBe("T-spin mini Double\nAll clear");
  expect(h.node("clear-power").textContent).toBe("5");
  for (const [b2b, tint] of [
    [4, "#00ffcc"], [5, "#00ff99"], [8, "#00ff00"], [12, "#ffff00"], [16, "#ffc600"],
    [24, "#ff5500"], [30, "#ff0000"], [32, "#ff0011"], [48, "#ff0099"], [60, "#ff00ff"],
    [77, "#933eff"], [100, "#0091ff"], [123, "#44c4f3"], [150, "#94ffe4"],
    [250, "#ffdd87"], [500, "#ffffff"], [501, "#ffffff"],
  ] as const) {
    Object.assign(game.stats, { chainLength: b2b + 1, b2b, surge: b2b });
    h.refresh();
    expect(h.node("b2b-count").textContent).toBe(String(b2b));
    expect(h.node("b2b-value").getAttribute("data-charged")).toBe("");
    expect(h.node("b2b-value").getAttribute("style")).toContain(`--b2b-digits: ${String(b2b).length}`);
    expect(h.node("b2b-value").getAttribute("style")).toContain(`--surge-color: ${tint};`);
    const before = h.writes(); h.refresh(); expect(h.writes()).toBe(before);
  }
  Object.assign(game, { lastClear: null });
  Object.assign(game, { stats: { ...game.stats, combo: -1, chainLength: 0, b2b: 0, surge: 0 } });
  h.refresh();
  expect(h.node("combo-count").textContent).toBe("0");
  expect(h.node("clear-label").textContent).toBe("");
  expect(h.node("clear-power").textContent).toBe("");
  expect(h.node("b2b-count").textContent).toBe("0");
  expect(h.node("b2b-value").getAttribute("data-charged")).toBeNull();
  expect(h.node("b2b-value").getAttribute("style")).toBeNull();
});

test("Sprint timer retains millisecond updates and finesse changes after placements", () => {
  const h = harness();
  const run = h.context.solo!;
  h.refresh();
  expect(h.node("zen-status").hidden).toBe(false);
  run.apply(Input.LeftDown, 100);
  run.apply(Input.LeftUp, 100);
  run.apply(Input.RightDown, 101);
  run.apply(Input.RightUp, 101);
  run.apply(Input.HardDrop, 102);
  h.refresh();
  expect(run.game.finesse.faults).toBeGreaterThan(0);
  expect(h.node("finesse-count").textContent).toBe(finesseSummary(run.game.finesse));
  expect(h.node("zen-status").hidden).toBe(true);
  run.tick(1334); h.refresh();
  expect(h.node("elapsed-time").textContent).toBe("0:01.234");
  run.tick(1335); h.refresh();
  expect(h.node("elapsed-time").textContent).toBe("0:01.235");
});

test("Sprint keeps its clock running while Settings is open and releases held input", async () => {
  const h = harness();
  let now = 0;
  const context = Object.assign(h.context, {
    startSprintRecording, seed: undefined, modeRequest: 0, handling: DEFAULT_HANDLING,
    performance: { now: () => now }, cancelKeyCapture() {},
    resetOnFinesseFault: false, soundOnFinesseFault: false,
    homePreferences: createHomePreferences(() => ({ getItem: () => null, setItem() {} })),
    soundedGame: null, soundedResult: null, gameSounds: { reset() {}, observe() {} },
    stopPlayback() {}, showView() {}, focusView() {},
    inputMount: { ...h.context.inputMount, setTouchBlocked() {} },
    countdown: { ...h.context.countdown, cancel() {} },
    activePlayback: () => null, settingsFromMenu: false, restoreSettingsTab() {}, ACTIONS,
  });
  const launch = appFunction<["sprint", boolean]>("launchMode", "\nfunction restart()", context);
  await launch("sprint", false);
  expect(context.music.prepare).toHaveBeenCalledWith("sprint");
  expect(context.music.setPlaying).toHaveBeenLastCalledWith(true);
  Object.assign(context, {
    restartOnFinesseFault: () => false,
    releaseSoloControls: appFunction("releaseSoloControls", "\nfunction focusView", context),
    resume: appFunction("resume", "\n// Before a dialog covers the game", context),
    holdGame: appFunction<[boolean]>("holdGame", "\nlet settingsFromMenu", context),
  });
  const open = appFunction<[boolean]>("openSettings", "\nfunction closeSettings", context);
  const close = appFunction("closeSettings", "\nasync function launchMode", context);
  h.node("nav-settings-button").addEventListener("click", () => open(false));
  const run = context.solo as SprintRecorder;
  expect(h.node("nav-settings-button").disabled).toBe(false);
  run.apply(Input.LeftDown, ++now);
  context.pressed.set("ArrowLeft", "left");
  h.node("nav-settings-button").dispatchEvent(new Event("click"));
  expect(h.node("settings-dialog").open).toBe(true);
  expect(context.music.setPlaying).toHaveBeenLastCalledWith(false);
  expect(context.pressed.size).toBe(0);
  expect(run.paused).toBe(false);
  now += 3000;
  h.frame(now);
  expect(h.node("elapsed-time").textContent).toBe("0:03.000");
  close();
  expect(h.node("settings-dialog").open).toBe(false);
  expect(context.music.setPlaying).toHaveBeenLastCalledWith(true);
  for (let i = 0; !run.result && i < 30; i++) run.apply(Input.HardDrop, ++now);
  expect(run.result!.elapsedMs).toBe(now - 1);
  const replay = await run.finish();
  const verified = await verifySprintReplayExecution(replay!);
  expect(verified.result).toEqual(run.result!);
  const ops = replay!.records.map(record => record.op);
  expect(ops).toContainEqual({ type: "input", atMs: 1, input: Input.LeftUp });
  expect(ops.some(op => op.type === "pause")).toBe(false);
});

test("restart and Zen/Sprint switching reset statistics, timer and visibility", () => {
  const h = harness("zen");
  h.context.solo!.tick(250);
  h.context.solo!.apply(Input.HardDrop, 300);
  h.refresh();
  expect(h.node("zen-status").textContent).toBe("Ctrl+Z to undo");
  for (const mode of ["sprint", "zen", "sprint"] as const) {
    h.context.solo = new Singleplayer(mode, 108, 0);
    h.context.display = h.context.solo.game;
    h.refresh();
    expect(h.node("line-count").textContent).toBe(mode === "sprint" ? "0 / 40" : "0");
    expect(h.node("elapsed-time").textContent).toBe("0:00.000");
    expect(h.node("sprint-clock").hidden).toBe(mode !== "sprint");
    expect(h.node("finesse-count").textContent).toBe(finesseSummary(h.context.solo.game.finesse));
    expect(h.node("clear-label").textContent).toBe("");
  }
});

test.each(["complete", "failed"])("%s results keep text, focus and repeated refresh behavior", outcome => {
  const h = harness();
  Object.assign(h.context.solo!, { result: { outcome, elapsedMs: 12345, stats: { lines: 40, pieces: 102 }, finesse: { evaluated: 100, faults: 2, points: 490 } } });
  h.context.pressed.set("Space", "drop");
  h.refresh();
  expect(h.node("sprint-result").hidden).toBe(false);
  expect(h.node("sprint-outcome").textContent).toBe(outcome === "complete" ? "Sprint complete" : "Topped out");
  expect(h.context.music.setPlaying).toHaveBeenLastCalledWith(false);
  expect(h.node("result-time").textContent).toBe("0:12.345");
  expect(h.node("result-lines").textContent).toBe(`40 / 40 lines cleared${outcome === "failed" ? ". Attempt failed." : ""}`);
  expect(h.node("result-pieces").textContent).toBe("102 pieces placed");
  expect(h.node("result-finesse").textContent).toBe(`Finesse ${finesseSummary(h.context.solo!.result!.finesse)}`);
  expect(h.context.document.focused).toBe(h.node("sprint-result-title"));
  expect(h.context.pressed.size).toBe(0);
  const before = h.writes(); h.refresh(); expect(h.writes()).toBe(before);
});

test("preview labels and width follow game state", () => {
  const h = harness("zen");
  h.context.solo!.tick(250);
  h.render();
  expect(h.node("hold-preview").getAttribute("aria-label")).toBe("Hold empty");
  h.context.solo!.apply(Input.Hold, 251); h.render();
  expect(h.node("hold-preview").getAttribute("aria-label")).toBe(`Held piece ${h.context.LETTERS[h.context.display.held!]}`);
  const nextHeld = h.context.display.piece;
  h.context.solo!.apply(Input.Hold, 252); h.render();
  expect(h.node("hold-preview").getAttribute("aria-label")).toBe(`Held piece ${h.context.LETTERS[nextHeld]}`);
  expect(h.node("next-preview").getAttribute("aria-label")).toBe("Next pieces:" + Array.from(h.context.display.previews, p => ` ${h.context.LETTERS[p]}`).join(""));
  h.context.solo = new Singleplayer("zen", 108, 0, undefined, 12);
  h.context.display = h.context.solo.game; h.render();
  expect(h.styleValues.get("--board-ratio")).toBe("1.2");
  expect(h.node("board").getAttribute("aria-label")).toBe("42tris playfield");
});

test("multiplayer frame displays checkpoint statistics, score, top-out and waiting status", () => {
  const h = harness("zen");
  const state = h.context.display.saveState();
  const session = {
    name: "Player", playerId: "p", room: { phase: "playing", options: { mode: "practice" } }, canPlay: true,
    prediction: { gameState: () => state },
    checkpoint: { state: { roster: ["p"], scores: [1], players: [{ game: state }] } },
  };
  h.context.online = { session, update() {} };
  h.frame(100);
  expect(h.node("status").textContent).toBe("Player (you), 1 point");
  expect(h.node("zen-status").textContent).toBe("Ctrl+Z to undo. Restart resets your board.");
  const replacement = new Singleplayer("zen", 108, 0).game;
  replacement.tick(250);
  replacement.apply(Input.HardDrop, 251);
  const next = replacement.saveState();
  next.lastResult = { ...next.lastResult!, stats: { ...next.lastResult!.stats, chainLength: 6, b2b: 5, surge: 5 } };
  session.prediction.gameState = () => next;
  session.checkpoint.state.players[0].game = next;
  session.checkpoint.state.scores[0] = 3;
  next.state.topOut = true;
  h.frame(116);
  expect(h.node("status").textContent).toBe("Player (you), 3 points, Top out");
  expect(h.node("finesse-count").textContent).toBe(finesseSummary(snapshotDisplay(next).finesse));
  expect(h.node("b2b-count").textContent).toBe("5");
  expect(h.node("b2b-value").getAttribute("data-charged")).toBe("");
  h.context.phonePortrait.matches = true;
  h.frame(120);
  expect(h.node("finesse-count").textContent).toBe("100.0%");
  const before = h.writes(); h.frame(124); expect(h.writes()).toBe(before);
  session.room.phase = "waiting"; h.frame(132);
  expect(h.node("status").hidden).toBe(true);
});

test("Sprint replay playback, seeking and exit restore the live result and replay metadata", async () => {
  const h = harness();
  const run = startSprintRecording(108, 0, h.context.solo!.game.handling);
  for (let at = 100; !run.result; at += 100) run.apply(Input.HardDrop, at);
  await run.completion;
  await Promise.resolve();
  const recording = sprintRecordingFor(run)!;
  expect(recording).not.toBeNull();
  h.context.solo = run; h.context.display = run.game;
  h.refresh();
  expect(h.node("watch-replay-button").textContent).toBe("Watch replay");
  expect(h.node("watch-replay-button").getAttribute("title")).toBe("Watch this attempt from the beginning");
  const before = h.writes(); h.refresh(); expect(h.writes()).toBe(before);
  h.context.openingPlayback = true; h.refresh();
  expect(h.node("watch-replay-button").disabled).toBe(true);
  expect(h.node("watch-replay-button").textContent).toBe("Opening replay…");
  h.context.openingPlayback = false;
  h.context.playback = await SprintPlayback.create(recording.replay);
  h.node("sprint-result").hidden = true;
  h.frame(0); h.frame(100);
  expect(h.node("elapsed-time").textContent).toBe(formatTime(h.context.playback.elapsedMs));
  expect(h.node("zen-status").hidden).toBe(true);
  await h.context.playback.seek(0);
  h.context.display = snapshotDisplay(h.context.playback.state) as typeof h.context.display;
  h.refresh();
  expect(h.node("elapsed-time").textContent).toBe("0:00.000");
  expect(h.node("line-count").textContent).toBe("0 / 40");
  h.context.playback.seek(h.context.playback.durationMs);
  h.frame(200);
  expect(h.node("sprint-result").hidden).toBe(true);
  expect(h.node("finesse-count").textContent).toBe(finesseSummary(run.game.finesse));
  Object.assign(h.context, {
    activePlayback: () => h.context.playback,
    matchReplayHost: h.node("match-replay-host"), replaySeek: h.node("replay-seek"), replayBar: h.node("replay-bar"),
    showView() {},
  });
  Object.assign(h.context, { stopPlayback: appFunction("stopPlayback", "\nfunction backToResults", h.context) });
  appFunction("backToResults", "\nfunction watchCompetitiveReplay", h.context)();
  expect(h.node("sprint-result").hidden).toBe(false);
  expect(h.node("result-time").textContent).toBe(formatTime(run.result!.elapsedMs));
  expect(h.node("elapsed-time").textContent).toBe(formatTime(run.elapsedMs));
  expect(h.node("finesse-count").textContent).toBe(finesseSummary(run.game.finesse));
});

test("Marathon+ HUD, local garbage meter, callout, zero-write stability, and result panel", () => {
  const h = harness("marathon");
  h.refresh();
  h.render();
  expect(h.node("sprint-clock").hidden).toBe(false);
  expect(h.node("clock-label").textContent).toBe("Time");
  expect(h.node("zen-status").hidden).toBe(false);
  expect(h.node("zen-status").textContent).toBe("Make your first move to begin.");
  expect(h.node("marathon-hud").hidden).toBe(false);
  expect(h.node("blitz-score-wrap").hidden).toBe(true);
  expect(h.node("blitz-level-wrap").hidden).toBe(true);
  expect(h.node("marathon-pps").textContent).toBe("0.00");
  expect(h.node("marathon-distance").textContent).toBe("0 m");
  expect(h.node("marathon-gravity").textContent).toBe("0.02");
  expect(h.node("marathon-frost-wrap").hidden).toBe(true);
  expect(h.context.localMeter.hidden).toBe(false);
  expect(h.context.localMeter.getAttribute("aria-valuenow")).toBe("0");
  expect(h.context.localMeter.getAttribute("data-phase")).toBe("travel");
  expect(h.context.localMeter.getAttribute("data-windup")).toBe("false");

  const before = h.writes();
  for (let i = 0; i < 5; i++) { h.refresh(); h.render(); }
  expect(h.writes()).toBe(before);

  // Switching away from Marathon+ while pendingGarbage === 0 still clears data-phase/data-windup
  const marathonSolo = h.context.solo!;
  h.context.solo = new Singleplayer("sprint", 108, 0);
  h.context.display = h.context.solo.game;
  h.refresh();
  expect(h.context.localMeter.hidden).toBe(true);
  expect(h.context.localMeter.getAttribute("data-phase")).toBeNull();
  expect(h.context.localMeter.getAttribute("data-windup")).toBeNull();
  const afterClear = h.writes();
  h.refresh();
  expect(h.writes()).toBe(afterClear);

  // Restore Marathon+ and verify status hides, clears unlock the Frost countdown, and results format Marathon+
  h.context.solo = marathonSolo;
  h.context.display = marathonSolo.game;
  h.refresh();
  h.context.solo!.apply(Input.HardDrop, 100);
  h.refresh();
  expect(h.node("marathon-pps").textContent).toBe("1.00");
  h.context.solo!.tick(8000);
  h.refresh();
  expect(h.node("zen-status").hidden).toBe(true);
  expect(h.node("marathon-distance").textContent).toBe("1 m");
  expect(h.node("marathon-frost-wrap").hidden).toBe(true);

  for (let i = 0; i < 21; i++) {
    const game = marathonSolo.game;
    game.board.fill(0);
    game.board.fill(Piece.L, (ROWS - 4) * COLS);
    for (let y = ROWS - 4; y < ROWS; y++) game.board[y * COLS + 4] = 0;
    Object.assign(game, { piece: Piece.I, rot: 1, x: 2, y: SPAWN_Y });
    marathonSolo.apply(Input.HardDrop, 8100 + i * 100);
  }
  marathonSolo.tick(10200);
  h.refresh();
  expect(marathonSolo.marathon!.level).toBeGreaterThanOrEqual(300);
  expect(h.node("marathon-pps").textContent).toBe("4.20");
  expect(h.node("marathon-distance").textContent).toBe("265 m");
  expect(h.node("marathon-frost-wrap").hidden).toBe(false);
  expect(h.node("marathon-frost").textContent).toMatch(/^\d+s$/);

  for (let t = 10300; !marathonSolo.result && t < 18000; t += 50) marathonSolo.apply(Input.HardDrop, t);
  const result = marathonSolo.result!;
  Object.assign(marathonSolo, { result: {
    ...result, elapsedMs: 218368, stats: { ...result.stats, attack: 137 },
    marathon: { ...result.marathon, stage: 6, maxB2b: 7, maxCombo: 3, tSpinDoubles: 4, quads: 9 },
  } });
  h.refresh();
  expect(h.node("sprint-result").hidden).toBe(false);
  expect(h.node("result-mode-label").textContent).toBe("Marathon+");
  expect(h.node("marathon-result-grade").hidden).toBe(false);
  expect(h.node("sprint-outcome").hidden).toBe(true);
  expect(h.node("blitz-result-score").hidden).toBe(true);
  expect(h.node("result-grade").textContent).toBe(result.marathon!.grade);
  expect(h.node("result-time").textContent).toBe("Time 3:38.368");
  expect(h.node("marathon-result-stats").hidden).toBe(false);
  expect(h.node("sprint-result-stats").hidden).toBe(true);
  expect(h.node("result-attack").textContent).toBe("137");
  expect(h.node("result-marathon-pps").textContent).toBe((result.stats.pieces / 218.368).toFixed(2));
  expect(h.node("result-distance").textContent).toBe(`${result.marathon!.meters} m`);
  expect(h.node("result-apm").textContent).toBe("37.6");
  expect(h.node("result-max-b2b").textContent).toBe("7");
  expect(h.node("result-max-combo").textContent).toBe("3");
  expect(h.node("result-t-spin-doubles").textContent).toBe("4");
  expect(h.node("result-quads").textContent).toBe("9");
  expect(h.node("contact-badge").hidden).toBe(true);
  Object.assign(marathonSolo, { result: {
    ...result, marathon: { ...result.marathon, meters: 3050, maxB2b: 39, contactMeters: 2631 },
  } });
  h.node("sprint-result").hidden = true;
  h.refresh();
  expect(h.node("contact-badge").hidden).toBe(false);
  expect(h.node("contact-distance").textContent).toBe("2,631 m");
  expect(h.node("contact-preview").hidden).toBe(true);
  expect(h.node("watch-replay-button").hidden).toBe(true);

  Object.assign(marathonSolo, { result: { ...result, elapsedMs: 0 } });
  h.node("sprint-result").hidden = true;
  h.refresh();
  expect(h.node("result-apm").textContent).toBe("N/A");
  expect(h.node("contact-badge").hidden).toBe(true);

  // Switching back to Sprint hides marathon HUD & local garbage meter and restores Sprint labels
  h.context.solo = new Singleplayer("sprint", 108, 0);
  h.context.display = h.context.solo.game;
  h.node("sprint-result").hidden = true;
  h.refresh();
  expect(h.node("marathon-hud").hidden).toBe(true);
  expect(h.context.localMeter.hidden).toBe(true);
  expect(h.context.localMeter.getAttribute("data-phase")).toBeNull();
  expect(h.context.localMeter.getAttribute("data-windup")).toBeNull();
  expect(h.node("clock-label").textContent).toBe("Sprint");
  for (let t = 100; !h.context.solo.result && t < 3000; t += 100) h.context.solo.apply(Input.HardDrop, t);
  h.refresh();
  expect(h.node("sprint-result").hidden).toBe(false);
  expect(h.node("marathon-result-grade").hidden).toBe(true);
  expect(h.node("sprint-outcome").hidden).toBe(false);
  expect(h.node("result-grade").textContent).toBe("");
  expect(h.node("marathon-result-stats").hidden).toBe(true);
  expect(h.node("sprint-result-stats").hidden).toBe(false);
  expect(h.node("watch-replay-button").hidden).toBe(false);
});

test("GameSounds triggers clutch event on post-clear clutch spawn and hold clutch spawn", () => {
  const clips: string[] = [];
  const pack = { name: "Clutch", clutch: "https://example.com/clutch.ogg", hold: "https://example.com/hold.ogg" };
  const sounds = new GameSounds(() => pack, next => { for (const c of next) clips.push(c.url); });

  const g = new Game(108);
  g.tick(0);
  g.apply(Input.Hold, 0);
  const held = g.held!;
  sounds.observe(g, g);
  clips.length = 0;

  // Post-clear clutch spawn triggers "clutch"
  const next = g.previews[0] as PieceId;
  g.board.fill(Piece.L, 39 * COLS, 39 * COLS + 8);
  g.board[(SPAWN_Y + MINOS[next][0][1] - 1) * COLS + spawnX(next) + MINOS[next][0][0]] = Piece.Z;
  g.board[(SPAWN_Y + MINOS[held][0][1] - 1) * COLS + spawnX(held) + MINOS[held][0][0]] = Piece.Z;
  Object.assign(g, { piece: Piece.O, rot: 0, x: 8, y: 37 });
  g.apply(Input.HardDrop, 1);
  sounds.observe(g, g, Input.HardDrop);
  expect(g.clutchCount).toBe(1);
  expect(clips).toContain(pack.clutch);

  // Hold clutch spawn triggers "clutch" even though clutchCount stays 1
  clips.length = 0;
  g.apply(Input.Hold, 2);
  sounds.observe(g, g, Input.Hold);
  expect(g.y).toBeLessThan(SPAWN_Y);
  expect(clips).toContain(pack.clutch);

  // Unobstructed next placement resets clutchCount and does not trigger "clutch"
  clips.length = 0;
  g.board.fill(0);
  Object.assign(g, { piece: Piece.O, rot: 0, x: 8, y: 38 });
  g.apply(Input.HardDrop, 3);
  sounds.observe(g, g, Input.HardDrop);
  expect(g.clutchCount).toBe(0);
  expect(clips).not.toContain(pack.clutch);
});
