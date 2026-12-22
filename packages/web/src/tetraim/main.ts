import "../ui/theme.css";
import "./tetraim.css";
import { ArenaPhysics, cleanName, EndReason, FRAG_LIMIT, loadRapier, type Phase } from "@42tris/tetraim";
import { ACTIONS, DEFAULT_BINDINGS, keyName, keysLabel, normalizeBindings, rebind, type Action, type Bindings } from "./bindings";
import type { JoinMode } from "./net";
import { DEFAULT_HANDLING, type Handling } from "@42tris/core";
import { HANDLING_STORAGE_KEY, parseHandling } from "../handling-storage";
import type { SkinState } from "../skin-state";

/**
 * Tetraim page bootstrap. The lobby is plain DOM and loads instantly; Babylon,
 * Rapier and the Colyseus client are fetched only when a match is joined.
 */

interface ArenaSettings { sensitivity: number; fov: number; volume: number; antialias: boolean; name: string; bindings: Bindings }
const STORAGE_KEY = "42tris.tetraim.settings";
const DEFAULTS: ArenaSettings = { sensitivity: 1, fov: 100, volume: 0.5, antialias: true, name: "", bindings: DEFAULT_BINDINGS };

function loadSettings(): ArenaSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<ArenaSettings>;
    return { ...DEFAULTS, ...raw, bindings: normalizeBindings(raw.bindings) };
  } catch { return { ...DEFAULTS, bindings: normalizeBindings(null) }; }
}

function saveSettings(s: ArenaSettings) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const lobby = $<HTMLElement>("#lobby");
const arena = $<HTMLElement>("#arena");
const form = $<HTMLFormElement>("#lobby-form");
const nameInput = $<HTMLInputElement>("#player-name");
const codeInput = $<HTMLInputElement>("#room-code");
const status = $<HTMLElement>("#lobby-status");
const overlay = $<HTMLElement>("#arena-overlay");
const overlayTitle = $<HTMLElement>("#overlay-title");
const overlayText = $<HTMLElement>("#overlay-text");
const playButton = $<HTMLButtonElement>("#overlay-play");
const rematchButton = $<HTMLButtonElement>("#overlay-rematch");
const copyButton = $<HTMLButtonElement>("#overlay-copy");
const leaveButton = $<HTMLButtonElement>("#overlay-leave");
const canvas = $<HTMLCanvasElement>("#arena-canvas");

const settings = loadSettings();
nameInput.value = settings.name;
const inviteCode = new URLSearchParams(location.search).get("room");
if (inviteCode) codeInput.value = inviteCode.toUpperCase().slice(0, 6);

function bindRange(id: string, key: "sensitivity" | "fov" | "volume", format: (v: number) => string) {
  const input = $<HTMLInputElement>(`#${id}`);
  const output = $<HTMLOutputElement>(`#${id === "sensitivity" ? "sens" : id}-value`);
  input.value = String(settings[key]);
  output.textContent = format(settings[key]);
  input.addEventListener("input", () => {
    settings[key] = Number(input.value);
    output.textContent = format(settings[key]);
    saveSettings(settings);
    session?.applySettings();
  });
}
bindRange("sensitivity", "sensitivity", v => v.toFixed(2));
bindRange("fov", "fov", v => `${v}°`);
bindRange("volume", "volume", v => `${Math.round(v * 100)}%`);
const aa = $<HTMLInputElement>("#antialias");
aa.checked = settings.antialias;
aa.addEventListener("change", () => { settings.antialias = aa.checked; saveSettings(settings); });

// Rebinding: each action's keys are a button; click it, then press the new key.
const bindingsList = $<HTMLElement>("#bindings");
let listening: { action: Action; button: HTMLButtonElement } | null = null;

function renderBindings() {
  bindingsList.replaceChildren();
  let group = "";
  for (const { action, label, group: g } of ACTIONS) {
    if (g !== group) {
      group = g;
      const h = document.createElement("h3");
      h.textContent = g === "Move" ? "Moving" : "Tetris (works any time)";
      bindingsList.append(h);
    }
    const row = document.createElement("div");
    row.className = "binding";
    const name = document.createElement("span");
    name.textContent = label;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "key";
    button.textContent = keysLabel(settings.bindings, action);
    button.setAttribute("aria-label", `${label}: ${button.textContent}. Click to change.`);
    button.addEventListener("click", () => {
      if (listening) renderBindings();
      listening = { action, button: bindingsList.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)! };
      listening.button.textContent = "Press a key…";
      listening.button.dataset.listening = "";
    });
    button.dataset.action = action;
    row.append(name, button);
    bindingsList.append(row);
  }
  tetrisHint.textContent = tetrisHintText(settings.bindings);
}

let skinState: Promise<SkinState | undefined> | undefined;
/**
 * The skin chosen on the site's settings page, loaded once per page. Tiles use
 * Classic colours until it has loaded; the board redraws when it has. If the
 * skin code can't be loaded, the match still starts in Classic colours, and
 * the next match tries again.
 */
function siteSkins(): Promise<SkinState | undefined> {
  return skinState ??= import("../skin-state").then(({ SkinState }) => {
    const skins = new SkinState(() => localStorage);
    void skins.select(skins.preferences.active, false);
    return skins;
  }).catch(error => {
    // A failed import or a throw while setting up skins: Classic colours this time.
    console.error(error);
    skinState = undefined;
    return undefined;
  });
}

/** The site's saved handling (settings page), or the defaults if none or unreadable. */
function siteHandling(): Handling {
  try { return parseHandling(localStorage.getItem(HANDLING_STORAGE_KEY)); }
  catch { return { ...DEFAULT_HANDLING }; }
}

function tetrisHintText(b: Bindings): string {
  const first = (a: Action) => (b[a][0] ? keyName(b[a][0]) : "?");
  return `${first("pieceLeft")} ${first("pieceRight")} ${first("rotate")} ${first("softDrop")} + ${first("hardDrop")}, or hold right click (${first("tetrisMode")} to stay in tetris mode)`;
}

// Capture the next key while a binding button is listening, before anything else sees it.
document.addEventListener("keydown", e => {
  if (!listening) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.code !== "Escape") {
    settings.bindings = rebind(settings.bindings, listening.action, e.code);
    saveSettings(settings);
    session?.applySettings();
  }
  const action = listening.action;
  listening = null;
  renderBindings();
  bindingsList.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.focus();
}, true);
document.addEventListener("click", e => {
  // Clicking anywhere but a key button cancels.
  if (listening && !(e.target as HTMLElement).closest(".key")) { listening = null; renderBindings(); }
});
$<HTMLButtonElement>("#reset-bindings").addEventListener("click", () => {
  settings.bindings = normalizeBindings(null);
  saveSettings(settings);
  session?.applySettings();
  renderBindings();
});
const tetrisHint = arena.querySelector<HTMLElement>(".tetris-hint")!;
renderBindings();

interface Session {
  applySettings(): void;
  leave(): Promise<void>;
}
let session: Session | undefined;
let busy = false;

async function startSession(mode: JoinMode) {
  if (busy) return;
  busy = true;
  settings.name = cleanName(nameInput.value);
  nameInput.value = settings.name;
  saveSettings(settings);
  status.textContent = "Loading the arena…";
  form.querySelectorAll("button").forEach(b => { b.disabled = true; });
  // Everything created below, released by teardown in reverse order.
  const cleanup: (() => void | Promise<void>)[] = [];
  let ended = false;
  const teardown = async (message: string) => {
    if (ended) return;
    ended = true;
    for (const step of cleanup.reverse()) {
      try { await step(); } catch (error) { console.error(error); }
    }
    session = undefined;
    arena.hidden = true;
    lobby.hidden = false;
    if (location.search) history.replaceState(null, "", "/tetraim");
    status.textContent = message;
    form.querySelectorAll("button").forEach(b => { b.disabled = false; });
    busy = false;
  };
  try {
    const [{ TetraimRenderer }, { ArenaInput }, { ArenaHud }, { ArenaAudio }, { ArenaGame }, { TetrisPanel }, net, rapier, guns, skins] = await Promise.all([
      import("./render"), import("./input"), import("./hud"), import("./audio"), import("./game"), import("./tetris-panel"),
      import("./net"), loadRapier(), import("./gun-models").then(m => m.loadGuns()), siteSkins(),
    ]);
    const physics = new ArenaPhysics(rapier);
    cleanup.push(() => physics.free());
    status.textContent = mode.kind === "join" ? `Joining ${mode.code.toUpperCase()}…` : "Finding a room…";

    lobby.hidden = true;
    arena.hidden = false;
    const renderer = new TetraimRenderer(canvas, guns, { antialias: settings.antialias });
    cleanup.push(() => renderer.dispose());
    const input = new ArenaInput(canvas);
    cleanup.push(() => input.dispose());
    const hud = new ArenaHud(arena);
    cleanup.push(() => { arena.querySelector("[data-feed]")!.replaceChildren(); });
    const tetrisPanel = new TetrisPanel(arena.querySelector<HTMLElement>("[data-tetris]")!, () => skins?.loaded);
    if (skins) cleanup.push(skins.subscribeLoaded(() => tetrisPanel.invalidate()));
    const audio = new ArenaAudio();
    cleanup.push(() => audio.dispose());
    let phase: Phase = "waiting";
    let winner = -1;
    let myId = -1;
    let reason: EndReason = EndReason.None;

    const aimHint = arena.querySelector<HTMLElement>("#aim-hint")!;
    cleanup.push(() => { aimHint.hidden = true; });
    aimHint.querySelector<HTMLButtonElement>("#aim-leave")!.onclick = () => { void teardown(""); };
    // There's no pause: with the mouse free mid-match, the game runs on and
    // only a small hint shows. The full card is for waiting and the end.
    const showOverlay = () => {
      const card = !input.locked && (phase === "waiting" || phase === "ended");
      overlay.hidden = !card;
      aimHint.hidden = input.locked || card;
      if (!card) return;
      const over = phase === "ended";
      overlayTitle.textContent = over ? (winner === myId ? "Victory!" : "Defeat") : "Waiting for an opponent";
      const why = reason === EndReason.TopOut ? (winner === myId ? "Your opponent's board topped out." : "Your board topped out.")
        : reason === EndReason.Frags ? `First to ${FRAG_LIMIT} frags.` : "";
      overlayText.textContent = over ? `${why} Run it back?` : "Share the invite link, or wait for a quick-match player. Click Play to capture the mouse; Esc frees it, and the match never pauses.";
      playButton.textContent = over ? "Look around" : "Play";
      rematchButton.hidden = !over;
      copyButton.hidden = phase !== "waiting";
    };

    const game = new ArenaGame(renderer, physics, input, hud, tetrisPanel, audio, {
      onPhase(p, w, id, r) {
        phase = p; winner = w; myId = id; reason = r;
        if (p === "ended" && input.locked) document.exitPointerLock();
        rematchButton.disabled = false;
        showOverlay();
      },
      onLeft(code) {
        void teardown(code === 1000 || code === 4000 ? "" : "Disconnected from the arena.");
      },
    });
    cleanup.push(() => game.dispose());
    const applySettings = () => {
      input.sensitivity = 0.0022 * settings.sensitivity;
      input.bindings = settings.bindings;
      renderer.setFov(settings.fov);
      audio.volume = settings.volume;
    };
    applySettings();
    input.onLockChange = showOverlay;

    // The tetris board plays with the handling set on the site's settings page.
    const connection = await net.ArenaConnection.open(net.tetraimEndpoint(location), mode, settings.name, game, siteHandling());
    if (ended) { await connection.leave(); return; }
    cleanup.push(() => connection.leave());
    game.attach(connection);
    history.replaceState(null, "", `/tetraim?room=${connection.code}`);
    game.start();
    renderer.resize();
    const onResize = () => renderer.resize();
    window.addEventListener("resize", onResize);
    cleanup.push(() => window.removeEventListener("resize", onResize));
    showOverlay();
    session = { applySettings, leave: () => teardown("") };
    // Development-only handle for inspecting a live match from DevTools or tests.
    if (import.meta.env.DEV) Object.assign(window, { __tetraim: { renderer, game, input } });

    playButton.onclick = () => { void input.lock(); };
    canvas.onclick = () => { if (!input.locked) void input.lock(); };
    aimHint.onclick = e => { if (e.target === aimHint || (e.target as HTMLElement).tagName === "SPAN") void input.lock(); };
    rematchButton.onclick = () => { rematchButton.disabled = true; game.rematch(); overlayText.textContent = "Waiting for your opponent to accept…"; };
    leaveButton.onclick = () => { void teardown(""); };
    copyButton.textContent = "Copy invite link";
    copyButton.onclick = () => {
      const link = `${location.origin}/tetraim?room=${connection.code}`;
      if (!navigator.clipboard) { copyButton.textContent = link; return; }
      void navigator.clipboard.writeText(link).then(() => { copyButton.textContent = "Link copied"; }, () => { copyButton.textContent = link; });
    };
  } catch (error) {
    console.error(error);
    await teardown(describeJoinError(error));
  }
}

function describeJoinError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|invalid|locked|full/i.test(message)) return "That room doesn't exist or is already full.";
  if (/fetch|network|connect|ECONNREFUSED|Failed/i.test(message)) return "Can't reach the Tetraim server. Is it running?";
  return `Couldn't join: ${message}`;
}

form.addEventListener("submit", event => {
  event.preventDefault();
  void startSession({ kind: "quick" });
});
form.querySelector<HTMLButtonElement>("[data-mode=create]")!.addEventListener("click", () => { void startSession({ kind: "create" }); });
form.querySelector<HTMLButtonElement>("[data-mode=join]")!.addEventListener("click", () => {
  const code = codeInput.value.trim();
  if (!/^[A-Za-z0-9]{6}$/.test(code)) { status.textContent = "Room codes are 6 letters or digits."; codeInput.focus(); return; }
  void startSession({ kind: "join", code });
});
codeInput.addEventListener("keydown", event => {
  if (event.key === "Enter") { event.preventDefault(); form.querySelector<HTMLButtonElement>("[data-mode=join]")!.click(); }
});
window.addEventListener("pagehide", () => { void session?.leave(); });
if (!settings.name) nameInput.focus();
