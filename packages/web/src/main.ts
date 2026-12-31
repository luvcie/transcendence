import "virtual:uno.css";
import "./ui/theme.css";
import "./ui/controls.css";
import { mountAudioSettings } from "./audio-settings";
import { setText, setHidden, setDisabled, setAttributeIfChanged } from "./dom-update";
import { mountReplayControls } from "./replay-controls";
import { mountCompetitivePlayback } from "./competitive-playback";
import type { requestCompetitiveReplay } from "./replay-request";
import {
  ROWS,
  type PieceId,
  type InputId,
} from "@42tris/core";
import { mountBackgroundSettings } from "./background-settings";
import { loadHandling, setupBoardZoomSettings, setupDisplayChoice, setupDisplayToggle, setupGameplayLoadoutSettings, setupHandling, setupSurgeIcon, setupTouchDisplaySettings } from "./settings";
import { ACTIONS, type Action } from "./keybinds";
import { loadKeybinds, setupKeybinds } from "./keybind-settings";
import { SkinState } from "./skin-state";
import { setupSettingsTabs, setupSkins } from "./skin-settings";
import { SoundPlayer } from "./sound-player";
import { SoundState } from "./sound-state";
import { mountGameplayLoadout } from "./gameplay-loadout";
import { setupSounds } from "./sound-settings";
import { Music } from "./music";
import { mountNowPlaying } from "./now-playing";
import { mountVolumeOverlay } from "./volume-overlay";
import { GameSounds } from "./game-sounds";
import { reducedMotion, setClearShake, setPieceEffects } from "./piece-effects";
import { BoardShake } from "./board-shake";
import { createMarathonPps } from "./marathon-pps";
import { mountMarathonPractice } from "./marathon-practice";
import { mountMarathonScene } from "./marathon-scene";
import { mountBoardShakeSettings } from "./board-shake-settings";
import { withMatchReplaySounds, withSprintReplaySounds, type ReplaySoundOutput } from "./replay-sounds";
import { drawPiecePreview } from "./tile-renderer";
import { fitCanvas, pixelRatio, setFastSkins } from "./canvas-resolution";
import { drawBoard } from "./board-view";
import { mountOnline } from "./online-view";
import { mountGuestName } from "./guest-name";
import { dismissSettingsOnBackdrop } from "./settings-dialog";
import { MultiplayerSkinPreference, setupMultiplayerSkinSetting, shareableSkinId } from "./multiplayer-skins";
import { mountGameplayInput } from "./gameplay-input";
import { createTouchControls } from "./touch-controls";
import { mountHoldExit } from "./hold-exit";
import { mountGuestMenuEscape } from "./guest-menu";
import { createClient } from "@42tris/protocol/client";
import { AccountState } from "./account/account-state";
import { mountAccountDialog } from "./account/account-dialog";
import { mountAccountMenu } from "./account/account-menu";
import { renderOnlineWaiting } from "./waiting-view";
import { bindGameStats, snapshotDisplay, type GameDisplay } from "./game-display";
import { initialView, mountAppView, onlineView, toolPaths, type ToolView } from "./app-view";
import { createHomePreferences } from "./home-contract";
import { mountHomeScreen } from "./home-screen";
import { ICE_ROW_MAX_HP, Singleplayer, SINGLEPLAYER_MODES, formatTime, finesseSummary, type SingleplayerMode } from "./singleplayer";
import { SprintRecorder } from "@42tris/replay";
import { abandonSprintRecording, sprintRecordingFor, startSprintRecording } from "./sprint-recording";
import { SprintPlayback } from "./sprint-playback";
import { SessionDiagnostics } from "./session-diagnostics";
import { configuredInputLead } from "./netplay-options";
import { SprintCountdown } from "./sprint-training";
import { mountEmojiEditor } from "./emoji-editor";
import { mountMinolens } from "./minolens/view";

let online: ReturnType<typeof mountOnline> | undefined;
let invite = new URL(location.href).searchParams.get("room");
// Configuration is immutable until page reload; localStorage cannot authorize lead.
const netplayParams = new URL(location.href).searchParams;
const inputLeadMs = configuredInputLead(netplayParams);
// Opt-in only: append ?diagnostics or set localStorage["42tris.diagnostics"] = "1".
const netDiagnostics = (() => {
  try {
    return netplayParams.has("diagnostics") || localStorage.getItem("42tris.diagnostics") === "1"
      ? new SessionDiagnostics() : undefined;
  } catch { return undefined; }
})();
if (netDiagnostics) (globalThis as unknown as { __42trisNetDiagnostics?: SessionDiagnostics }).__42trisNetDiagnostics = netDiagnostics;
let hasResume = false;
try { hasResume = !!sessionStorage.getItem("42tris.resume"); } catch { /* Online session will report storage failures. */ }
const practiceEntry = location.pathname === "/debug" || location.pathname === "/debug/";
const entryView = practiceEntry ? "solo" : initialView(location.href, hasResume);
let atHome = entryView !== "lobby";
const homePreferences = createHomePreferences(() => localStorage);
const skins = new SkinState(() => localStorage);
void skins.select(skins.preferences.active, false);
const showView = mountAppView(document, host => mountHomeScreen(host, {
  preferences: homePreferences, skins,
  actions: { chooseMode, openEditor },
}));
showView(entryView);

const canvas = document.querySelector<HTMLCanvasElement>("#board")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const guestName = mountGuestName(document.querySelector<HTMLElement>("#guest-name-editor")!, () => online?.session);
const holdCanvas = document.querySelector<HTMLCanvasElement>("#hold-preview")!;
const holdCtx = holdCanvas.getContext("2d")!;
const nextCanvas = document.querySelector<HTMLCanvasElement>("#next-preview")!;
const nextCtx = nextCanvas.getContext("2d")!;
const touchControls = createTouchControls(document.querySelector<HTMLElement>("#game-touch-controls")!);
const coarsePointer = matchMedia("(pointer: coarse)");
const phonePortrait = matchMedia("(pointer: coarse) and (max-width: 663px) and (orientation: portrait)");
const renderStats = bindGameStats(document);
const sprintClock = document.querySelector<HTMLElement>("#sprint-clock")!;
const clockLabel = document.querySelector<HTMLElement>("#clock-label")!;
const elapsedTime = document.querySelector<HTMLElement>("#elapsed-time")!;
const resultPanel = document.querySelector<HTMLElement>("#sprint-result")!;
const resultModeLabel = document.querySelector<HTMLElement>("#result-mode-label")!;
const watchReplayButton = document.querySelector<HTMLButtonElement>("#watch-replay-button")!;
const replayBar = document.querySelector<HTMLElement>("#replay-bar")!;
const replayToggle = document.querySelector<HTMLButtonElement>("#replay-toggle")!;
const zenStatus = document.querySelector<HTMLParagraphElement>("#zen-status")!;
const localMeter = document.querySelector<HTMLElement>("[data-local-meter]")!;
const marathonHud = document.querySelector<HTMLElement>("#marathon-hud")!;
const marathonLevelEl = document.querySelector<HTMLElement>("#marathon-level")!;
const marathonStageEl = document.querySelector<HTMLElement>("#marathon-stage")!;
const marathonDistanceWrap = document.querySelector<HTMLElement>("#marathon-distance-wrap")!;
const marathonDistanceEl = document.querySelector<HTMLElement>("#marathon-distance")!;
const marathonPps = createMarathonPps();
const marathonPpsEl = document.querySelector<HTMLElement>("#marathon-pps")!;
const marathonGravityEl = document.querySelector<HTMLElement>("#marathon-gravity")!;
const marathonFrostWrap = document.querySelector<HTMLElement>("#marathon-frost-wrap")!;
const marathonFrostEl = document.querySelector<HTMLElement>("#marathon-frost")!;
const marathonIceWrap = document.querySelector<HTMLElement>("#marathon-ice-wrap")!;
const marathonIceEl = document.querySelector<HTMLElement>("#marathon-ice")!;
const marathonCallout = document.querySelector<HTMLElement>("#marathon-callout")!;
const LETTERS = "_ZLOSIJT";
const pressed = new Map<string, Action>();
const countdown = new SprintCountdown();
const countdownOverlay = document.querySelector<HTMLElement>("#sprint-countdown")!;
let resetOnFinesseFault = false;
let soundOnFinesseFault = false;
const bindings = loadKeybinds();
const multiplayerSkins = new MultiplayerSkinPreference();
setupMultiplayerSkinSetting(multiplayerSkins);
const soundPlayer = new SoundPlayer();
const cancelKeyCapture = setupKeybinds(bindings, soundPlayer);
const youtubeHost = document.createElement("div");
youtubeHost.id = "youtube-player";
document.querySelector("main")!.append(youtubeHost);
const music = new Music(() => soundPlayer.audio(), () => localStorage, youtubeHost);
const nowPlaying = mountNowPlaying(document.querySelector<HTMLElement>("#now-playing")!, music);
const sounds = new SoundState(() => localStorage, (pack, signal, mode) => soundPlayer.load(pack, signal, mode));
const audioSettings = mountAudioSettings(document.querySelector<HTMLElement>("#audio-settings")!, music, sounds,
  syncMusic, enabled => soundSettings.setEnabled(enabled), nowPlaying.refresh);
const soundSettings = setupSounds(sounds, soundPlayer, audioSettings.refreshSounds);
const disposeGameplayLoadout = mountGameplayLoadout(document.querySelector<HTMLElement>("#gameplay-loadout")!, skins, sounds);
const gameSounds = new GameSounds(() => sounds.preferences.enabled && sounds.preferences.active !== "silent" ? sounds.loaded?.pack : undefined,
  clips => {
    if (sounds.preferences.enabled && sounds.loaded && !document.hidden && !atHome && !settingsDialog.open && !accountDialog.open && !activePlayback()) soundPlayer.play(clips, sounds.loaded);
  }, () => !!online || soundOnFinesseFault);
const replaySoundOutput: ReplaySoundOutput = {
  pack: () => sounds.preferences.enabled && sounds.preferences.active !== "silent" ? sounds.loaded?.pack : undefined,
  play: clips => {
    if (sounds.preferences.enabled && sounds.loaded && !document.hidden && !settingsDialog.open) soundPlayer.play(clips, sounds.loaded);
  },
  stop: () => soundPlayer.stop(),
};
const marathonScene = mountMarathonScene();
let practice: ReturnType<typeof mountMarathonPractice> | undefined;
function leavePractice() {
  practice?.dispose();
  practice = undefined;
}
const backgrounds = mountBackgroundSettings(document.querySelector<HTMLElement>("#settings-backgrounds")!,
  document.querySelector<HTMLImageElement>("#gameplay-background")!, marathonScene);
const restoreSettingsTab = setupSettingsTabs(cancelKeyCapture, setupSkins(skins), soundSettings.show, backgrounds.show);
void sounds.select(sounds.preferences.active, false);
const unlockSounds = () => {
  if (sounds.preferences.enabled && sounds.preferences.active !== "silent") {
    void soundPlayer.unlock().catch((error: Error) => { sounds.message = `Audio unavailable: ${error.message}`; sounds.changed(); });
  }
};
window.addEventListener("pointerdown", unlockSounds);
window.addEventListener("keydown", unlockSounds);
let showGhost = setupDisplayToggle("#ghost-preview", "42tris.ghost", enabled => { showGhost = enabled; });
const setShowFinesse = (enabled: boolean) => { document.documentElement.toggleAttribute("data-show-finesse", enabled); };
setShowFinesse(setupDisplayToggle("#show-finesse", "42tris.showFinesse", setShowFinesse));
setupGameplayLoadoutSettings();
const boardShakeSettings = mountBoardShakeSettings(document.querySelector<HTMLElement>("#board-shake-settings")!, setClearShake);
const boardShake = new BoardShake();
setupDisplayChoice("#piece-effects", "42tris.pieceEffects", setPieceEffects);
setupBoardZoomSettings();
setFastSkins(setupDisplayToggle("#fast-skins", "42tris.fastSkins", setFastSkins));
void setupSurgeIcon();
setupTouchDisplaySettings(coarsePointer);
// Zen is selected per game; old preferences no longer control gameplay.
try { localStorage.removeItem("42tris.zen"); } catch { /* Storage is optional. */ }

// Desynchronized canvas lets the browser skip the compositor queue, lowering input latency.
const ctx = canvas.getContext("2d", { desynchronized: true })!;

const widthSelect = document.querySelector<HTMLSelectElement>("#solo-width")!;
try {
  const saved = Number(localStorage.getItem("42tris.boardWidth"));
  if (Number.isInteger(saved) && saved >= 4 && saved <= 12) widthSelect.value = String(saved);
} catch { /* Use the default when storage is unavailable. */ }
widthSelect.addEventListener("change", () => {
  try { localStorage.setItem("42tris.boardWidth", widthSelect.value); } catch { /* Selection remains available for this session. */ }
});
let handling = loadHandling();
let seed: number | undefined;
let solo: Singleplayer | SprintRecorder | null = null;
let soundedResult: Singleplayer["result"] = null;
let soundedGame: Singleplayer["game"] | null = null;
let pendingMode: SingleplayerMode | null = null;
let modeRequest = 0;
let display: GameDisplay | null = null;
let playback: SprintPlayback | null = null;
let competitivePlayback: ReturnType<typeof mountCompetitivePlayback> | null = null;
const matchReplayHost = document.querySelector<HTMLElement>("#match-replay-host")!;
const replaySeek = document.querySelector<HTMLInputElement>("#replay-seek")!;
function activePlayback() { return competitivePlayback ?? playback; }
let openingPlayback = false;
let lastFrameAt: number | null = null;
setupHandling(handling, value => {
  handling = value;
  if (!online && !playback) { solo?.setHandling(value, performance.now()); inputMount.clear(); }
});

const pauseDialog = document.querySelector<HTMLDialogElement>("#pause-dialog")!;
const settingsDialog = document.querySelector<HTMLDialogElement>("#settings-dialog")!;
const abandonDialog = document.querySelector<HTMLDialogElement>("#abandon-dialog")!;
const navSettingsButton = document.querySelector<HTMLButtonElement>("#nav-settings-button")!;
const guestMenu = document.querySelector<HTMLDetailsElement>("#guest-menu")!;
const guestSummary = guestMenu.querySelector("summary")!;
const disposeGuestMenuEscape = mountGuestMenuEscape(window, guestMenu);
const accountDialog = document.querySelector<HTMLDialogElement>("#account-dialog")!;
const account = new AccountState(createClient(location.origin).api.auth);
const accountForm = mountAccountDialog(accountDialog, { account, close: closeAccount });
const disposeAccountMenu = mountAccountMenu({ label: guestSummary, panel: guestMenu.querySelector<HTMLElement>(".guest-menu-panel")! }, {
  account, signIn: openAccount,
  signedOut: () => { guestMenu.open = false; guestSummary.focus({ preventScroll: true }); },
});
void account.refresh();
const pauseSettingsButton = document.querySelector<HTMLButtonElement>("#settings-button")!;
const emojiView = document.querySelector<HTMLElement>("#emoji-view")!;
const minolensView = document.querySelector<HTMLElement>("#minolens-view")!;

function gameplayActive() {
  return !atHome && !activePlayback() && !document.hidden && !document.querySelector("dialog[open]")
    && !online?.detailsOpen && !countdown.active && (online ? online.session.canPlay : !!solo && !solo.paused && !solo.result);
}
const volumeOverlay = mountVolumeOverlay(document, window, {
  active: gameplayActive, sfx: sounds, music, feedback: () => soundPlayer.volumeFeedback(), changed: syncMusic,
});
const holdExit = mountHoldExit(window, document, {
  active: () => !atHome && !online && !activePlayback() && !!solo && !solo.paused && !solo.result
    && !document.hidden && !settingsDialog.open && !accountDialog.open && !pauseDialog.open && !abandonDialog.open,
  exit: () => showLocalMenu(),
});

let musicActive = false;
function syncMusic() {
  const active = musicActive = gameplayActive();
  if (!active) volumeOverlay.hide();
  const playing = active && document.hasFocus();
  void music.setPlaying(playing);
  nowPlaying.setActive(playing);
}

function releaseSoloControls() {
  const now = performance.now();
  for (const action of new Set(pressed.values())) {
    const binding = ACTIONS[action];
    if ("up" in binding) solo?.apply(binding.up, now);
  }
  inputMount.clear();
  restartOnFinesseFault();
}

function focusView() {
  const gameView = document.querySelector<HTMLElement>("#game-view")!;
  if (gameView.hidden && atHome && emojiView.hidden && minolensView.hidden) {
    showView.focusHome();
    return;
  }
  const heading = !atHome ? "#view-title" : !emojiView.hidden ? "#emoji-title"
    : "#minolens-title";
  (gameView.hidden ? document.querySelector<HTMLElement>(heading)! : gameView).focus({ preventScroll: true });
}

function pause() {
  holdExit.cancel();
  if (playback || online || !solo || !SINGLEPLAYER_MODES[solo.mode].pausable || solo.paused || solo.result) return;
  solo.setPaused(true, performance.now());
  syncMusic();
  refreshHud();
  if (solo.result) return;
  inputMount.clear();
  pauseDialog.showModal();
}

async function resume() {
  const game = solo;
  const request = modeRequest;
  if (!online && !activePlayback() && game && !game.result) {
    const preparing = music.prepare(game.mode === "blitz" ? "sprint" : game.mode);
    if (game.mode === "zen") {
      await preparing;
      if (solo !== game || request !== modeRequest || document.hidden || !document.hasFocus()) return;
    }
  } else if (online) {
    void music.prepare("marathon");
  }
  // The header button that opened the dialog being closed gets the focus back when there is no game to return to.
  const opener = settingsDialog.open ? navSettingsButton : accountDialog.open ? guestSummary : null;
  cancelKeyCapture();
  settingsDialog.close();
  accountDialog.close();
  pauseDialog.close();
  if (!online && !playback && solo && SINGLEPLAYER_MODES[solo.mode].pausable) solo.setPaused(false, performance.now());
  syncMusic();
  if (opener && (atHome || solo?.result || activePlayback())) opener.focus({ preventScroll: true });
  else focusView();
}

// Before a dialog covers the game: a replay, Marathon+ and Zen pause, Sprint and Blitz keep running,
// an online game releases them. From the pause menu the game is already paused.
function holdGame(fromMenu: boolean) {
  holdExit.cancel();
  const replay = activePlayback();
  if (replay) { replay.pause(); lastFrameAt = null; syncPlaybackControls(); }
  if (fromMenu) pauseDialog.close();
  else if (online) online.session.release();
  else if (!solo || SINGLEPLAYER_MODES[solo.mode].pausable) {
    solo?.setPaused(true, performance.now());
    inputMount.clear();
  } else releaseSoloControls();
}

let settingsFromMenu = false;
function openSettings(fromMenu: boolean) {
  settingsFromMenu = fromMenu;
  holdGame(fromMenu);
  restoreSettingsTab();
  settingsDialog.showModal();
  refreshHud();
  syncMusic();
}

// Sign in and sign up, from the header's account menu: it holds the game like Settings does.
function openAccount() {
  guestMenu.open = false;
  holdGame(false);
  accountForm.reset();
  accountDialog.showModal();
  refreshHud();
  syncMusic();
}

function closeAccount() {
  // Empty the form now, so a typed password does not stay in the page.
  accountForm.reset();
  void resume();
}

function closeSettings() {
  if (!settingsFromMenu) { resume(); return; }
  cancelKeyCapture();
  settingsDialog.close();
  pauseDialog.showModal();
  pauseSettingsButton.focus({ preventScroll: true });
}

async function launchMode(mode: SingleplayerMode, training = mode === "sprint" && homePreferences.getSnapshot().sprint.resetOnFinesseFault) {
  holdExit.cancel();
  volumeOverlay.hide();
  const request = ++modeRequest;
  if (mode === "zen") {
    status.textContent = "Loading Zen…";
    status.hidden = false;
    await music.prepare(mode);
    if (request !== modeRequest) return;
  } else void music.prepare(mode === "blitz" ? "sprint" : mode);
  countdown.cancel();
  countdownOverlay.hidden = true;
  resetOnFinesseFault = mode === "sprint" && training;
  soundOnFinesseFault = mode === "marathon" || mode === "blitz" ? false : homePreferences.getSnapshot()[mode].soundOnFinesseFault;
  stopPlayback();
  const random = new Uint32Array(1);
  do { crypto.getRandomValues(random); } while (random[0] === seed);
  seed = random[0];
  const now = performance.now();
  if (mode === "sprint" || mode === "blitz") {
    solo = startSprintRecording(seed, now, handling, resetOnFinesseFault, mode);
  } else {
    abandonSprintRecording();
    solo = new Singleplayer(mode, seed, now, handling, Number(widthSelect.value));
  }
  marathonPps.reset();
  marathonScene.reset(mode === "marathon", practice?.reset());
  if (mode === "marathon") void soundPlayer.prepareIce();
  display = solo.game;
  gameSounds.reset();
  soundedResult = null;
  soundedGame = solo.game;
  atHome = false;
  observeGame(display, solo.game);
  resultPanel.hidden = true;
  inputMount.setTouchBlocked(false);
  showView("solo");
  refreshHud();
  status.textContent = `${SINGLEPLAYER_MODES[mode].name} (${solo.game.width} wide)`;
  inputMount.clear();
  if (SINGLEPLAYER_MODES[mode].pausable && (document.hidden || !document.hasFocus() || settingsDialog.open)) {
    solo.setPaused(true, performance.now());
    if (!settingsDialog.open) pauseDialog.showModal();
  }
  syncMusic();
  focusView();
}

function restart() {
  if (activePlayback()) return;
  if (online) { online.session.practice("practiceReset"); return; }
  if (solo) void launchMode(solo.mode, resetOnFinesseFault);
}

function restartOnFinesseFault(): boolean {
  if (!resetOnFinesseFault || !(solo instanceof SprintRecorder)
    || !countdown.restartOnFault(solo.game.finesse.faults, () => { void launchMode("sprint", true); }, () => performance.now())) return false;
  countdownOverlay.textContent = "3";
  countdownOverlay.hidden = false;
  inputMount.releaseTouches();
  syncMusic();
  return true;
}

async function abandonSolo(): Promise<boolean> {
  holdExit.cancel();
  if (!solo?.active) return true;
  const wasPaused = solo.paused;
  if (SINGLEPLAYER_MODES[solo.mode].pausable) solo.setPaused(true, performance.now());
  else releaseSoloControls();
  syncMusic();
  inputMount.clear();
  refreshHud();
  if (!solo.active) return true;
  document.querySelector("#abandon-description")!.textContent = `Your ${SINGLEPLAYER_MODES[solo.mode].name} progress will be lost.`;
  abandonDialog.returnValue = "cancel";
  const choice = new Promise<boolean>(resolve => {
    abandonDialog.addEventListener("close", () => resolve(abandonDialog.returnValue === "abandon"), { once: true });
  });
  abandonDialog.showModal();
  syncMusic();
  if (!await choice) {
    if (!wasPaused && SINGLEPLAYER_MODES[solo.mode].pausable) solo.setPaused(false, performance.now());
    syncMusic();
    if (!document.querySelector("dialog[open]")) {
      if (solo.result) document.querySelector<HTMLElement>("#sprint-result-title")!.focus({ preventScroll: true });
      else focusView();
    }
    return false;
  }
  return true;
}

function closeMenus() {
  cancelKeyCapture();
  settingsDialog.close();
  pauseDialog.close();
  inputMount.clear();
}

async function enterHome() {
  if (!await abandonSolo()) return;
  showLocalMenu();
}

function showLocalMenu(tool?: ToolView) {
  holdExit.cancel();
  volumeOverlay.hide();
  modeRequest++;
  music.release();
  countdown.cancel();
  countdownOverlay.hidden = true;
  stopPlayback();
  gameSounds.reset();
  soundPlayer.stop();
  abandonSprintRecording();
  closeMenus();
  online?.closeDetails();
  online?.session.release();
  solo = null;
  pendingMode = null;
  display = null;
  resultPanel.hidden = true;
  marathonHud.hidden = true;
  leavePractice();
  marathonScene.reset(false);
  marathonCallout.hidden = true;
  localMeter.hidden = true;
  localMeter.removeAttribute("data-phase");
  localMeter.removeAttribute("data-windup");
  atHome = true;
  status.textContent = "";
  if (tool) showTool(tool);
  else {
    showView("home");
    focusView();
  }
}

async function chooseMode(mode: SingleplayerMode) {
  if (online) {
    const room = online.session.room;
    if (room && !["playing", "paused", "countdown", "preparing", "roundResult"].includes(room.phase)
      && !confirm(`Leave your online room and start ${SINGLEPLAYER_MODES[mode].name}?`)) return;
    pendingMode = mode;
    online.local();
    return;
  }
  if (!await abandonSolo()) return;
  closeMenus();
  void launchMode(mode);
}

async function enterOnline() {
  if (!await abandonSolo()) return;
  volumeOverlay.hide();
  modeRequest++;
  music.release();
  // Multiplayer uses the Marathon+ playlist.
  void music.prepare("marathon");
  countdown.cancel();
  countdownOverlay.hidden = true;
  stopPlayback();
  gameSounds.reset();
  soundPlayer.stop();
  abandonSprintRecording();
  closeMenus();
  sprintClock.hidden = true;
  marathonHud.hidden = true;
  leavePractice();
  marathonScene.reset(false);
  marathonCallout.hidden = true;
  localMeter.removeAttribute("data-phase");
  localMeter.removeAttribute("data-windup");
  solo = null;
  atHome = false;
  resultPanel.hidden = true;
  inputMount.setTouchBlocked(true);
  touchControls.setUndoCount(null);
  display = null;
  showView(online ? onlineView(online.session.room, online.session.connected) : "lobby");
  if (online) {
    online.closeDetails();
    online.session.release();
    focusView();
    return;
  }
  const root = document.querySelector<HTMLElement>("#online")!;
  online = mountOnline(root, {
    clearKeys: () => { inputMount.clear(); volumeOverlay.hide(); }, handling: () => handling, skins, invite, diagnostics: netDiagnostics, inputLeadMs,
    skin: () => shareableSkinId(skins.preferences.active), skinMode: () => multiplayerSkins.mode,
    replay: watchCompetitiveReplay, settings: () => openSettings(false),
    view: view => {
      if (view !== "playing") volumeOverlay.hide();
      if (!atHome && !competitivePlayback) showView(view);
    },
    local() {
      online?.destroy();
      online = undefined;
      closeMenus();
      const mode = pendingMode;
      pendingMode = null;
      if (mode) void launchMode(mode);
      else enterHome();
    },
  });
  invite = null;
}

const pendingBoardKey = "42tris.minolensBoard";
let pasteEditorBoard: ReturnType<typeof mountEmojiEditor> | undefined;
function mountEditor() {
  if (!pasteEditorBoard) {
    // same sounds as zen, the main game ones stay quiet outside a game
    const editorSounds = new GameSounds(() => sounds.preferences.enabled ? sounds.loaded?.pack : undefined, clips => {
      if (sounds.preferences.enabled && sounds.loaded && !document.hidden && !emojiView.hidden && !settingsDialog.open) soundPlayer.play(clips, sounds.loaded);
    }, () => homePreferences.getSnapshot().zen.soundOnFinesseFault);
    pasteEditorBoard = mountEmojiEditor(emojiView, skins, { bindings, handling: () => handling, ghost: () => showGhost, sounds: editorSounds });
  }
  let board: string | null;
  try {
    board = sessionStorage.getItem(pendingBoardKey);
    if (board !== null) sessionStorage.removeItem(pendingBoardKey);
  } catch { return; }
  if (board !== null) pasteEditorBoard(board);
}

let minolensMounted = false;
function showTool(view: ToolView, push = true) {
  if (push && location.pathname !== toolPaths[view]) history.pushState(null, "", toolPaths[view]);
  showView(view);
  if (view === "emoji") mountEditor();
  else if (!minolensMounted) {
    minolensMounted = true;
    mountMinolens(minolensView, board => {
      try { sessionStorage.setItem(pendingBoardKey, board); } catch { return false; }
      showTool("emoji");
      window.scrollTo(0, 0);
      return true;
    });
  }
}
async function openEditor() {
  if (!await abandonSolo()) return;
  showLocalMenu("emoji");
  window.scrollTo(0, 0);
}

for (const [selector, view] of [["#emoji-screenshot", "minolens"], ["#minolens-back", "emoji"]] as const) {
  document.querySelector<HTMLAnchorElement>(selector)!.addEventListener("click", event => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    showTool(view);
    window.scrollTo(0, 0);
  });
}
window.addEventListener("popstate", () => {
  if (!atHome) return;
  const view = initialView(location.href, false);
  if (view === "emoji" || view === "minolens") showTool(view, false);
  else if (!emojiView.hidden || !minolensView.hidden) showLocalMenu();
});
for (const eventType of ["focusin", "pointerdown"]) {
  document.addEventListener(eventType, event => {
    if (guestMenu.open && event.target instanceof Node && !guestMenu.contains(event.target)) guestMenu.open = false;
  });
}
document.querySelector("#online-button")!.addEventListener("click", enterOnline);
for (const id of ["#home-button", "#solo-button", "#result-home-button", "#pause-home-button"]) document.querySelector(id)!.addEventListener("click", enterHome);
document.querySelector("#retry-button")!.addEventListener("click", restart);
document.querySelector("#watch-replay-button")!.addEventListener("click", () => { void watchSprintReplay(); });
const replayControls = mountReplayControls(document, {
  playback: activePlayback, resetClock: () => { lastFrameAt = null; }, exit: backToResults,
});
document.querySelector("#pause-restart-button")!.addEventListener("click", () => { closeMenus(); restart(); });
document.querySelector("#resume-button")!.addEventListener("click", resume);
pauseSettingsButton.addEventListener("click", () => openSettings(true));
navSettingsButton.addEventListener("click", () => {
  guestMenu.open = false;
  openSettings(false);
});
document.querySelector("#settings-back")!.addEventListener("click", closeSettings);
dismissSettingsOnBackdrop(settingsDialog, closeSettings);
for (const dialog of [pauseDialog, settingsDialog]) {
  dialog.addEventListener("cancel", e => e.preventDefault());
}
// Escape reaches toggleMenu first. Other ways to close it (a phone's back gesture) also let the game go on.
accountDialog.addEventListener("cancel", e => {
  e.preventDefault();
  closeAccount();
});
function handleFocusLoss() {
  volumeOverlay.hide();
  void music.setPlaying(false);
  nowPlaying.setActive(false);
  soundPlayer.stop();
  if (activePlayback()) {
    activePlayback()!.pause();
    lastFrameAt = null;
    inputMount.clear();
    syncPlaybackControls();
    return;
  }
  if (online) online.session.release();
  else if (solo && !SINGLEPLAYER_MODES[solo.mode].pausable) releaseSoloControls();
  else pause();
}

window.addEventListener("blur", handleFocusLoss);
window.addEventListener("focus", syncMusic);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) handleFocusLoss();
  else syncMusic();
});

function syncPlaybackControls(): void { replayControls.sync(); }

function stopPlayback(): void {
  online?.cancelReplay();
  if (!activePlayback()) return;
  competitivePlayback?.dispose();
  competitivePlayback = null;
  matchReplayHost.hidden = true;
  replaySeek.hidden = true;
  playback?.dispose();
  playback = null;
  replayBar.hidden = true;
  display = solo?.game ?? null;
  lastFrameAt = null;
  inputMount.clear();
}

function backToResults(): void {
  if (competitivePlayback) {
    stopPlayback();
    if (online && !atHome) {
      showView(onlineView(online.session.room, online.session.connected));
      online.update();
      document.querySelector<HTMLElement>("#view-title")!.focus({ preventScroll: true });
    }
    return;
  }
  if (!playback) return;
  stopPlayback();
  showView("solo");
  resultPanel.hidden = !solo?.result;
  status.textContent = solo ? `${SINGLEPLAYER_MODES[solo.mode].name} (${solo.game.width} wide)` : "";
  refreshHud();
  if (solo?.result) document.querySelector<HTMLElement>("#sprint-result-title")!.focus({ preventScroll: true });
}

function watchCompetitiveReplay(replay: Awaited<ReturnType<typeof requestCompetitiveReplay>>): void {
  stopPlayback();
  const audiblePlayback = withMatchReplaySounds(replay.playback, online?.session.playerId ?? replay.playback.state.roster[0], replaySoundOutput);
  competitivePlayback = mountCompetitivePlayback(matchReplayHost, audiblePlayback, replay.summary, replay.appearance, skins.load,
    () => multiplayerSkins.mode === "local" ? skins.loaded : null);
  showView("matchReplay");
  status.textContent = `${replay.playback.state.roster.length} players`;
  status.hidden = false;
  matchReplayHost.hidden = false;
  replayBar.hidden = false;
  inputMount.clear();
  lastFrameAt = null;
  syncPlaybackControls();
  replayToggle.focus({ preventScroll: true });
}

async function watchSprintReplay(): Promise<void> {
  const recorder = solo;
  if (playback || openingPlayback || !(recorder instanceof SprintRecorder) || !recorder.result) return;
  const recording = sprintRecordingFor(recorder);
  if (!recording) return;
  openingPlayback = true;
  watchReplayButton.disabled = true;
  let next: SprintPlayback;
  try {
    next = await SprintPlayback.create(recording.replay);
  } catch (error) {
    console.warn("Sprint replay playback failed:", error);
    openingPlayback = false;
    refreshHud();
    return;
  }
  openingPlayback = false;
  if (solo !== recorder || online || atHome) {
    next.dispose();
    return;
  }
  playback = withSprintReplaySounds(next, replaySoundOutput);
  showView("sprintReplay");
  resultPanel.hidden = true;
  replayBar.hidden = false;
  inputMount.clear();
  lastFrameAt = null;
  status.textContent = `${next.blitz ? "Blitz" : "40 lines"}, ${next.outcome === "complete" ? "completed attempt" : "topped out attempt"}`;
  display = snapshotDisplay(playback.state);
  refreshHud();
  syncPlaybackControls();
  replayToggle.focus({ preventScroll: true });
}

function refreshHud() {
  if (!display) return;
  const marathon = !online && !playback && solo?.mode === "marathon" ? solo.marathon : null;
  const blitz = online ? null : playback ? playback.blitz : solo?.mode === "blitz" ? solo.blitz : null;
  const sprint = playback ? !blitz : !online && solo?.mode === "sprint";
  const undoCount = solo?.undoCount ?? 0;
  if (!online) {
    touchControls.setUndoCount(!playback && solo?.mode === "zen" ? (display.starting ? 0 : undoCount) : null);
    if (marathon) {
      setHidden(localMeter, false);
      setAttributeIfChanged(localMeter, "aria-valuemax", String(Math.max(40, marathon.pendingGarbage)));
      setAttributeIfChanged(localMeter, "aria-valuenow", String(marathon.pendingGarbage));
      setAttributeIfChanged(localMeter, "aria-valuetext", `${marathon.pendingGarbage} incoming garbage lines`);
      setAttributeIfChanged(localMeter, "style", `--garbage: ${Math.min(marathon.pendingGarbage / 40, 1) * 100}%`);
      setAttributeIfChanged(localMeter, "data-phase", marathon.pendingPhase);
      setAttributeIfChanged(localMeter, "data-windup", String(marathon.windupActive));
    } else {
      setHidden(localMeter, true);
      if (localMeter.getAttribute("aria-valuenow") !== "0"
        || localMeter.getAttribute("data-phase") !== null
        || localMeter.getAttribute("data-windup") !== null) {
        setAttributeIfChanged(localMeter, "aria-valuemax", "40");
        setAttributeIfChanged(localMeter, "aria-valuenow", "0");
        setAttributeIfChanged(localMeter, "aria-valuetext", "0 incoming garbage lines");
        setAttributeIfChanged(localMeter, "style", "--garbage: 0%");
        localMeter.removeAttribute("data-phase");
        localMeter.removeAttribute("data-windup");
      }
    }
  }
  setHidden(sprintClock, !sprint && !marathon && !blitz);
  setText(clockLabel, marathon || blitz ? "Time" : "Sprint");
  setText(elapsedTime, formatTime(blitz ? blitz.remainingMs : playback ? playback.elapsedMs : solo?.elapsedMs ?? 0));
  renderStats(display, sprint, !!online && phonePortrait.matches);
  const showStatus = playback === null && (display.zen || ((sprint || marathon !== null || blitz !== null) && !solo?.started));
  setHidden(zenStatus, !showStatus);
  setText(zenStatus, online ? "Ctrl+Z to undo. Restart resets your board."
    : sprint ? "Make your first move to start the clock."
    : marathon || blitz ? "Make your first move to begin."
    : "Ctrl+Z to undo");
  setHidden(marathonHud, !marathon && !blitz);
  setHidden(marathonDistanceWrap, !marathon);
  const hudLabel = blitz ? "Blitz status" : "Marathon+ status";
  if ((marathon || blitz) && marathonHud.getAttribute("aria-label") !== hudLabel) {
    marathonHud.setAttribute("aria-label", hudLabel);
    setHidden(document.querySelector<HTMLElement>("#blitz-score-wrap")!, !blitz);
    setHidden(document.querySelector<HTMLElement>("#blitz-level-wrap")!, !blitz);
    setHidden(document.querySelector<HTMLElement>("#marathon-pps-wrap")!, !!blitz);
    setHidden(document.querySelector<HTMLElement>("#marathon-gravity-wrap")!, !!blitz);
  }
  if (blitz) {
    setText(marathonLevelEl, blitz.score.toLocaleString("en-US"));
    setText(marathonStageEl, String(blitz.level));
    setHidden(marathonFrostWrap, true);
    setHidden(marathonIceWrap, true);
  }
  if (marathon) {
    if (practice) practice.observe(marathon.meters, display.stats.b2b);
    else backgrounds.discover(marathon.meters);
    setText(marathonPpsEl, marathonPps.read(display.stats.pieces, solo!.elapsedMs));
    setText(marathonDistanceEl, `${marathon.meters} m`);
    setText(marathonGravityEl, marathon.gravityG.toFixed(2));
    setHidden(marathonFrostWrap, marathon.frostCountdownSec === null);
    if (marathon.frostCountdownSec !== null) setText(marathonFrostEl, `${Math.ceil(marathon.frostCountdownSec)}s`);
    setHidden(marathonIceWrap, marathon.iceHp.length === 0);
    if (marathon.iceHp.length > 0) {
      const shownHp = marathon.iceHp.find(hp => hp < ICE_ROW_MAX_HP) ?? marathon.iceHp[0];
      setText(marathonIceEl, `${marathon.iceHp.length} (${shownHp}/${ICE_ROW_MAX_HP})`);
    }
  }
  setHidden(marathonCallout, !marathon?.callout);
  if (marathon?.callout) setText(marathonCallout, marathon.callout);
  if (solo?.result && !online && !playback && resultPanel.hidden) {
    holdExit.cancel();
    syncMusic();
    const result = solo.result;
    const m = result.marathon;
    const b = result.blitz;
    setText(document.querySelector("#result-time")!, `${m || b ? "Time " : ""}${formatTime(result.elapsedMs)}`);
    setText(document.querySelector("#result-grade")!, m?.grade ?? "");
    setHidden(document.querySelector<HTMLElement>("#marathon-result-grade")!, !m);
    const contact = practice ? practice.contactPreview : m?.contactMeters;
    setHidden(document.querySelector<HTMLElement>("#contact-badge")!, contact == null);
    if (contact != null) {
      setText(document.querySelector("#contact-distance")!, contact.toLocaleString("en-US") + " m");
      setHidden(document.querySelector<HTMLElement>("#contact-preview")!, !practice);
    }
    setHidden(document.querySelector<HTMLElement>("#result-distance")!, !m);
    setHidden(document.querySelector<HTMLElement>("#blitz-result-score")!, !b);
    setHidden(document.querySelector<HTMLElement>("#sprint-outcome")!, !!m || (!!b && result.outcome === "complete"));
    setText(document.querySelector("#result-finesse")!, `Finesse ${finesseSummary(result.finesse)}`);
    setHidden(document.querySelector<HTMLElement>("#marathon-result-stats")!, !m);
    setHidden(document.querySelector<HTMLElement>("#blitz-result-stats")!, !b);
    setHidden(document.querySelector<HTMLElement>("#sprint-result-stats")!, !!m || !!b);
    setHidden(watchReplayButton, !!m);
    if (b) {
      const { lines, pieces } = result.stats;
      const seconds = result.elapsedMs / 1000;
      setText(resultModeLabel, "Blitz");
      setText(document.querySelector("#sprint-outcome")!, "Topped out");
      setText(document.querySelector("#result-points")!, b.score.toLocaleString("en-US"));
      setText(document.querySelector("#result-stage")!, String(b.level));
      setText(document.querySelector("#result-blitz-lines")!, String(lines));
      setText(document.querySelector("#result-blitz-lpm")!, seconds > 0 ? (lines * 60 / seconds).toFixed(2) : "N/A");
      setText(document.querySelector("#result-blitz-pieces")!, String(pieces));
      setText(document.querySelector("#result-blitz-pps")!, seconds > 0 ? (pieces / seconds).toFixed(2) : "N/A");
      setText(document.querySelector("#result-blitz-spp")!, pieces > 0 ? (b.score / pieces).toFixed(2) : "N/A");
      setText(document.querySelector("#result-blitz-t-spins")!, String(b.tSpins));
      setText(document.querySelector("#result-blitz-max-combo")!, String(b.maxCombo));
      setText(document.querySelector("#result-blitz-max-b2b")!, String(b.maxB2b));
      setText(document.querySelector("#result-blitz-all-clears")!, String(b.allClears));
    } else if (m) {
      setText(resultModeLabel, practice ? "Marathon+ practice" : "Marathon+");
      setText(document.querySelector("#result-attack")!, String(result.stats.attack));
      setText(document.querySelector("#result-apm")!, result.elapsedMs > 0 ? (result.stats.attack * 60000 / result.elapsedMs).toFixed(1) : "N/A");
      setText(document.querySelector("#result-marathon-lines")!, String(result.stats.lines));
      setText(document.querySelector("#result-marathon-pieces")!, String(result.stats.pieces));
      setText(document.querySelector("#result-marathon-pps")!, result.elapsedMs > 0 ? (result.stats.pieces * 1000 / result.elapsedMs).toFixed(2) : "0.00");
      setText(document.querySelector("#result-distance")!, `${m.meters} m`);
      setText(document.querySelector("#result-max-b2b")!, String(m.maxB2b));
      setText(document.querySelector("#result-max-combo")!, String(m.maxCombo));
      setText(document.querySelector("#result-t-spin-doubles")!, String(m.tSpinDoubles));
      setText(document.querySelector("#result-quads")!, String(m.quads));
      setText(document.querySelector("#result-sent")!, String(m.sent));
      setText(document.querySelector("#result-canceled")!, String(m.canceled));
      setText(document.querySelector("#result-received")!, String(m.received));
      setText(document.querySelector("#result-ice-shattered")!, String(m.iceShattered));
    } else {
      setText(resultModeLabel, "Sprint 40L");
      setText(document.querySelector("#sprint-outcome")!, result.outcome === "complete" ? "Sprint complete" : "Topped out");
      setText(document.querySelector("#result-lines")!, `${result.stats.lines} / 40 lines cleared${result.outcome === "failed" ? ". Attempt failed." : ""}`);
      setText(document.querySelector("#result-pieces")!, `${result.stats.pieces} pieces placed`);
    }
    setHidden(resultPanel, false);
    inputMount.clear();
    if (!document.querySelector("dialog[open]")) document.querySelector<HTMLElement>("#sprint-result-title")!.focus({ preventScroll: true });
  }
  if (!online && solo instanceof SprintRecorder && solo.result) {
    const recording = sprintRecordingFor(solo);
    const failed = !recording && solo.status === "failed";
    setDisabled(watchReplayButton, !recording || openingPlayback);
    const label = openingPlayback ? "Opening replay…"
      : recording ? "Watch replay" : failed ? "Replay unavailable" : "Preparing replay…";
    setText(watchReplayButton, label);
    setAttributeIfChanged(watchReplayButton, "title", recording ? "Watch this attempt from the beginning"
      : failed ? solo.error?.message ?? "This attempt could not be recorded."
      : "Verifying the recording…");
  }
}

function applyInput(input: InputId) {
  if (activePlayback() || countdown.active) return;
  if (online) {
    online.session.input(input);
    const state = online.session.prediction?.gameState();
    if (state) observeGame(snapshotDisplay(state), onlineGameIdentity(), input);
    return;
  }
  solo?.apply(input, performance.now());
  observeSoloSounds(input);
  if (restartOnFinesseFault()) return;
  if (solo && display !== solo.game) inputMount.clear();
  display = solo?.game ?? null;
  refreshHud();
}

function onlineGameIdentity() {
  const session = online!.session;
  const prediction = session.prediction!;
  return `${session.room?.code}:${session.room?.matchId}:${prediction.round}:${prediction.epoch}`;
}

function observeGame(game: GameDisplay, identity: unknown, input?: InputId, iceHit = false) {
  gameSounds.observe(game, identity, input, true, iceHit);
  boardShake.observe(game, identity, performance.now(), gameSounds.garbageCount, input);
}

function observeSoloSounds(input?: InputId) {
  if (!solo) return;
  if (soundedGame && soundedGame !== solo.game && soundedGame.topOut) gameSounds.observe(soundedGame, soundedGame, input);
  const marathon = solo.mode === "marathon" ? solo.marathon : null;
  const iceHit = marathon ? gameSounds.observeMarathon(marathon) : false;
  observeGame(solo.game, solo.game, input, iceHit);
  soundedGame = solo.game;
  if (solo.result && solo.result !== soundedResult) {
    soundedResult = solo.result;
    if (solo.result.outcome === "complete") gameSounds.event("success");
  }
}

function render(delta: number) {
  const shake = atHome || playback || competitivePlayback || !display || settingsDialog.open || reducedMotion?.matches
    ? 0 : boardShake.offset(performance.now(), boardShakeSettings.strength());
  const translate = shake === 0 ? "" : `0px ${shake.toFixed(2)}px`;
  const frameStyle = canvas.parentElement!.style;
  if (frameStyle.getPropertyValue("--board-shake") !== translate) frameStyle.setProperty("--board-shake", translate);
  const onlineUndo = !!online && !atHome && !playback && !competitivePlayback && phonePortrait.matches && online.session.canUndoPractice;
  if (online) touchControls.setUndoCount(onlineUndo ? 1 : null);
  if (atHome || competitivePlayback) return;
  setHidden(touchControls.restart, !!playback || (online ? online.session.room?.options.mode !== "practice" : !solo));
  const onlineBlocked = !!online && !online.session.canPlay;
  if (online && coarsePointer.matches) inputMount.setTouchBlocked(onlineBlocked && !onlineUndo);
  if (online && renderOnlineWaiting(document, online.session)) return;
  if (!display) return;
  const width = display.board.length / ROWS;
  const style = document.querySelector<HTMLElement>("#game-view")!.style;
  const ratio = String(width / 10);
  if (style.getPropertyValue("--board-ratio") !== ratio) style.setProperty("--board-ratio", ratio);
  setAttributeIfChanged(canvas, "aria-label", "42tris playfield");
  const holdCell = fitCanvas(holdCanvas, 5, 3);
  holdCtx.clearRect(0, 0, holdCanvas.width, holdCanvas.height);
  setAttributeIfChanged(holdCanvas, "aria-label", display.held === null ? "Hold empty" : `Held piece ${LETTERS[display.held]}`);
  if (display.held !== null) drawPiecePreview(holdCtx, display.held, holdCell, holdCanvas.width, holdCanvas.height, 0, skins.loaded);

  const nextCell = fitCanvas(nextCanvas, 5, 15);
  nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
  let nextLabel = "Next pieces:";
  for (let i = 0; i < display.previews.length; i++) {
    drawPiecePreview(nextCtx, display.previews[i] as PieceId, nextCell, nextCanvas.width, nextCell * 3, i * nextCell * 3, skins.loaded);
    nextLabel += ` ${LETTERS[display.previews[i]]}`;
  }
  setAttributeIfChanged(nextCanvas, "aria-label", nextLabel);
  const marathon = !online && !playback && solo?.mode === "marathon" ? solo.marathon : null;
  const ice = marathon?.iceHp.length
    ? { hp: marathon.iceHp, maxHp: ICE_ROW_MAX_HP, flash: marathon.refreezeFlash } : undefined;
  drawBoard(ctx, display, skins.loaded, showGhost, ice);
  if (marathon && !solo?.paused && !solo?.result)
    marathonScene.advance(marathon, delta, !!reducedMotion?.matches,
      practice?.b2b ?? display.stats.b2b, practice?.position);
}

function toggleMenu() {
  if (guestMenu.open) {
    guestMenu.open = false;
    guestSummary.focus({ preventScroll: true });
    return;
  }
  if (settingsDialog.open) { closeSettings(); return; }
  if (accountDialog.open) { closeAccount(); return; }
  if (activePlayback()) { backToResults(); return; }
  if (abandonDialog.open) abandonDialog.close("cancel");
  else if (online?.detailsOpen) online.closeDetails();
  else if (pauseDialog.open || (!online && solo?.paused)) resume();
}

const inputMount = mountGameplayInput(window, {
  bindings, pressed, touch: touchControls,
  editable: target => target instanceof HTMLElement && !!target.closest("input, textarea, select, button, summary, a, [contenteditable=true], [role=slider]"),
  blocked: action => countdown.active || abandonDialog.open || pauseDialog.open || settingsDialog.open || accountDialog.open
    || !!online?.detailsOpen || atHome || activePlayback() !== null
    || (online ? !(action === "undo" ? online.session.canUndoPractice : online.session.canPlay)
      : !solo || (solo.result ? action !== "restart" : solo.paused)),
  settingsOpen: () => settingsDialog.open,
  starting: () => display?.starting ?? true,
  menu: toggleMenu,
  undo() {
    if (activePlayback()) return;
    if (online) online.session.practice("practiceUndo");
    else if (solo?.undo(performance.now())) { inputMount.clear(); display = solo.game; gameSounds.reset(); refreshHud(); }
  },
  restart, input: applyInput, lateRelease: () => online?.session.release(),
});

function frame(now: number) {
  pixelRatio();
  online?.session.diagnostics?.frame(now);
  replayControls.flushSeek();
  const delta = lastFrameAt === null ? 0 : Math.min(Math.max(0, now - lastFrameAt), 100);
  lastFrameAt = now;
  guestName.update();
  if (competitivePlayback) {
    online?.session.tick();
    competitivePlayback.advance(delta);
    syncPlaybackControls();
  } else if (playback) {
    playback.advance(delta);
    display = snapshotDisplay(playback.state);
    refreshHud();
    syncPlaybackControls();
  } else if (online) {
    online.update();
    if (gameplayActive() !== musicActive) syncMusic();
    const session = online?.session;
    const state = session?.prediction?.gameState();
    if (state) { display = snapshotDisplay(state); observeGame(display, onlineGameIdentity()); refreshHud(); }
    else if (session && !session.checkpoint?.state) display = null;
    if (session) {
      const cp = session.checkpoint;
      const index = cp?.state?.roster.indexOf(session.playerId) ?? -1;
      const details = [`${session.name} (you)`];
      if (cp?.state && index >= 0) {
        const score = cp.state.scores[index];
        details.push(`${score} ${score === 1 ? "point" : "points"}`);
        if (cp.state.players[index].game.state.topOut) details.push("Top out");
      }
      const label = details.join(", ");
      if (status.textContent !== label) status.textContent = label;
      setHidden(status, session.room?.phase === "waiting");
    }
  } else if (solo) {
    setHidden(status, false);
    const counting = countdown.active;
    const label = countdown.label(now);
    if (counting && label === null) syncMusic();
    setHidden(countdownOverlay, label === null);
    if (label !== null) setText(countdownOverlay, label);
    else {
      solo.tick(performance.now());
      observeSoloSounds();
      restartOnFinesseFault();
    }
    if (display !== solo.game) inputMount.clear();
    display = solo.game;
    refreshHud();
  }
  render(delta);
  frameId = requestAnimationFrame(frame);
}

let frameId = requestAnimationFrame(frame);
window.addEventListener("pagehide", e => {
  holdExit.cancel(); modeRequest++; music.release(); soundPlayer.stop(); cancelAnimationFrame(frameId); handleFocusLoss(); online?.session.stop();
  if (!e.persisted) {
    backgrounds.dispose();
    marathonScene.dispose();
    disposeGameplayLoadout();
    showView.disposeHome(); audioSettings.dispose(); boardShakeSettings.dispose(); nowPlaying.dispose(); holdExit.dispose(); disposeGuestMenuEscape(); volumeOverlay.dispose();
    accountForm.dispose(); disposeAccountMenu();
    inputMount(); replayControls.dispose(); stopPlayback();
  }
});
// A page restored from the back/forward cache may have missed a log in or out in another tab.
window.addEventListener("pageshow", e => {
  if (!e.persisted) return;
  online?.session.start();
  if (solo && !solo.result) { void music.prepare(solo.mode === "blitz" ? "sprint" : solo.mode); syncMusic(); }
  else if (online) { void music.prepare("marathon"); syncMusic(); }
  frameId = requestAnimationFrame(frame);
  void account.refresh();
});
if (practiceEntry) {
  practice = mountMarathonPractice(meters => marathonScene.reset(true, meters), focusView);
  void launchMode("marathon");
} else if (entryView === "emoji" || entryView === "minolens") showTool(entryView, false);
else if (!atHome) enterOnline();
