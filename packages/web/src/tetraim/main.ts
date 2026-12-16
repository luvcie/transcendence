import "../ui/theme.css";
import "./tetraim.css";
import { ArenaPhysics, cleanName, EndReason, FRAG_LIMIT, loadRapier, type Phase } from "@42tris/tetraim";
import type { JoinMode } from "./net";

/**
 * Tetraim page bootstrap. The lobby is plain DOM and loads instantly; Babylon,
 * Rapier and the Colyseus client are fetched only when a match is joined.
 */

interface ArenaSettings { sensitivity: number; fov: number; volume: number; antialias: boolean; name: string }
const STORAGE_KEY = "42tris.tetraim.settings";
const DEFAULTS: ArenaSettings = { sensitivity: 1, fov: 100, volume: 0.5, antialias: true, name: "" };

function loadSettings(): ArenaSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<ArenaSettings>;
    return { ...DEFAULTS, ...raw };
  } catch { return { ...DEFAULTS }; }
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
    const [{ TetraimRenderer }, { ArenaInput }, { ArenaHud }, { ArenaAudio }, { ArenaGame }, { TetrisPanel }, net, rapier, guns] = await Promise.all([
      import("./render"), import("./input"), import("./hud"), import("./audio"), import("./game"), import("./tetris-panel"),
      import("./net"), loadRapier(), import("./gun-models").then(m => m.loadGuns()),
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
    const tetrisPanel = new TetrisPanel(arena.querySelector<HTMLElement>("[data-tetris]")!);
    const audio = new ArenaAudio();
    cleanup.push(() => audio.dispose());
    let phase: Phase = "waiting";
    let winner = -1;
    let myId = -1;
    let reason: EndReason = EndReason.None;

    const showOverlay = () => {
      if (input.locked) { overlay.hidden = true; return; }
      overlay.hidden = false;
      const over = phase === "ended";
      overlayTitle.textContent = over ? (winner === myId ? "Victory!" : "Defeat") : "Paused";
      const why = reason === EndReason.TopOut ? (winner === myId ? "Your opponent's board topped out." : "Your board topped out.")
        : reason === EndReason.Frags ? `First to ${FRAG_LIMIT} frags.` : "";
      overlayText.textContent = over ? `${why} Run it back?` : "Click Play to capture the mouse. Esc releases it.";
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
      renderer.setFov(settings.fov);
      audio.volume = settings.volume;
    };
    applySettings();
    input.onLockChange = showOverlay;

    const connection = await net.ArenaConnection.open(net.tetraimEndpoint(location), mode, settings.name, game);
    cleanup.push(() => connection.leave());
    if (ended) return;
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
    rematchButton.onclick = () => { rematchButton.disabled = true; game.rematch(); overlayText.textContent = "Waiting for your opponent to accept…"; };
    leaveButton.onclick = () => { void teardown(""); };
    copyButton.textContent = "Copy invite link";
    copyButton.onclick = () => {
      const link = `${location.origin}/tetraim?room=${connection.code}`;
      void navigator.clipboard?.writeText(link).then(() => { copyButton.textContent = "Link copied"; }, () => { copyButton.textContent = link; });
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
