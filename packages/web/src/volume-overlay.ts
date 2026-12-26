import { VolumeSteps, quietVolumeToLevel } from "./audio-volume";
import type { Music } from "./music";
import type { SoundState } from "./sound-state";

export function mountVolumeOverlay(root: Document, target: Window, options: {
  active(): boolean;
  sfx: SoundState;
  music: Pick<Music, "preferences" | "configure"> & Partial<Pick<Music, "current">>;
  feedback(): void;
  changed(): void;
}) {
  const overlay = root.querySelector<HTMLElement>("#volume-overlay")!;
  const channels = [
    { name: "sfx", state: options.sfx, element: root.querySelector<HTMLElement>("#volume-overlay-sfx")! },
    { name: "music", state: options.music, element: root.querySelector<HTMLElement>("#volume-overlay-music")! },
  ];
  const steps = new VolumeSteps();
  const pending = new Set<SoundState | typeof options.music>();
  let fadeTimer = 0, hideTimer = 0, saveTimer = 0;
  let quietWheel = 0;
  let quietTarget = "";
  function save() {
    target.clearTimeout(saveTimer);
    for (const state of pending) state.configure({ volume: state.preferences.volume });
    pending.clear();
  }
  function hide() {
    target.clearTimeout(fadeTimer);
    target.clearTimeout(hideTimer);
    overlay.hidden = true;
    quietWheel = 0;
    save();
  }
  function fade() {
    target.clearTimeout(fadeTimer);
    target.clearTimeout(hideTimer);
    fadeTimer = target.setTimeout(() => overlay.classList.add("fading"), 1200);
    hideTimer = target.setTimeout(hide, 5200);
  }
  function adjust(direction: number, selected?: string, exact?: number, ready = true) {
    if (!options.active()) { hide(); return; }
    const now = target.performance.now();
    let changed = false, sfxChanged = false;
    for (const { name, state, element } of channels) {
      if ((!selected || selected === name) && ready) {
        const volume = exact ?? steps.step(state.preferences.volume, direction, now);
        if (volume !== state.preferences.volume) {
          state.configure({ volume }, false);
          pending.add(state);
          changed = true;
          if (name === "sfx") sfxChanged = true;
        }
      }
      const volume = state.preferences.volume;
      const shown = name === "music" && options.music.current?.kind === "youtube" && volume < 0.15
        ? Math.round(volume * 100) / 100 : volume;
      const fill = quietVolumeToLevel(shown) / 1.5 * 100;
      const white = Math.min(100 * 2 / 3, fill);
      element.querySelector<HTMLElement>(".volume-bar")!.style.backgroundImage =
        `linear-gradient(to top, #fff 0%, #fff ${white}%, #ff0345 ${white}%, #ff0345 ${fill}%, #fff2 ${fill}%, #fff2 100%)`;
      const percent = Math.round(shown * 10000) / 100;
      element.setAttribute("data-volume-value", `${percent}%`);
      element.setAttribute("aria-valuenow", String(percent));
      element.setAttribute("aria-valuetext", `${percent}%${state.preferences.enabled ? "" : " (disabled)"}`);
    }
    if (changed) {
      options.changed();
      if (sfxChanged) options.feedback();
      target.clearTimeout(saveTimer);
      saveTimer = target.setTimeout(save, 150);
    }
    overlay.hidden = false;
    overlay.classList.remove("fading");
    target.clearTimeout(fadeTimer);
    target.clearTimeout(hideTimer);
    if (!overlay.contains(root.activeElement)) fade();
  }
  function wheel(event: WheelEvent) {
    if (!options.active() || event.ctrlKey || event.metaKey || !Number.isFinite(event.deltaY) || !event.deltaY) return;
    const element = event.target as Element | null;
    if (!element?.closest || element.closest("input, textarea, select, [contenteditable=true], details[open]")) return;
    event.preventDefault();
    const direction = Math.sign(-event.deltaY);
    const selected = element.closest<HTMLElement>("[data-volume-channel]")?.dataset.volumeChannel;
    let ready = true;
    const quiet = channels.some(({ name, state }) => (!selected || name === selected)
      && Math.round(state.preferences.volume * 100) <= 10);
    if (quiet) {
      // Wake immediately from silence, then collect small trackpad movements for each step.
      const pixels = Math.abs(event.deltaY) * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? target.innerHeight : 1);
      const currentTarget = selected ?? "both";
      if (quietTarget !== currentTarget || Math.sign(quietWheel) !== direction) quietWheel = 0;
      quietTarget = currentTarget;
      const fromSilence = direction > 0 && channels.some(({ name, state }) =>
        (!selected || selected === name) && state.preferences.volume === 0);
      if (fromSilence) quietWheel = 0;
      else {
        quietWheel += direction * Math.min(80, pixels);
        ready = Math.abs(quietWheel) >= 80;
        if (ready) quietWheel -= direction * 80;
      }
    } else quietWheel = 0;
    adjust(direction, selected, undefined, ready);
  }
  const keyHandlers = channels.map(({ name, element }) => {
    const handler = (event: KeyboardEvent) => {
      if (!["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      quietWheel = 0;
      adjust(event.key === "ArrowUp" || event.key === "ArrowRight" ? 1 : -1, name,
        event.key === "Home" ? 0 : event.key === "End" ? 2 : undefined);
    };
    element.addEventListener("keydown", handler);
    return () => element.removeEventListener("keydown", handler);
  });
  const focus = () => {
    target.clearTimeout(fadeTimer); target.clearTimeout(hideTimer);
    overlay.classList.remove("fading");
  };
  const blur = (event: FocusEvent) => { if (!overlay.contains(event.relatedTarget as Node | null)) fade(); };
  overlay.addEventListener("focusin", focus);
  overlay.addEventListener("focusout", blur);
  target.addEventListener("wheel", wheel, { passive: false });
  return { hide, dispose() {
    hide();
    target.removeEventListener("wheel", wheel);
    overlay.removeEventListener("focusin", focus);
    overlay.removeEventListener("focusout", blur);
    keyHandlers.forEach(remove => remove());
  } };
}
