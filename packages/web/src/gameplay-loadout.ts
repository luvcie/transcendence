import { setText } from "./dom-update";
import type { SkinState } from "./skin-state";
import { resolveSound, type SoundState } from "./sound-state";
import "./gameplay-loadout.css";

export function mountGameplayLoadout(root: HTMLElement, skins: SkinState, sounds: SoundState) {
  const skinLabel = root.querySelector("[data-skin]")!;
  const soundLabel = root.querySelector("[data-sfx]")!;
  const previous = sounds.changed;
  function update() {
    const skin = skins.loaded?.def.label ?? "Classic";
    const sound = resolveSound(sounds.preferences).label;
    const status = !sounds.preferences.enabled || sounds.preferences.volume === 0 ? " (muted)"
      : sounds.preferences.active === "silent" ? ""
      : !sounds.loaded ? sounds.message.includes("Using silence") ? " (unavailable)" : " (loading)"
      : sounds.loaded.failed ? " (some unavailable)" : "";
    setText(skinLabel, `Skin: ${skin}`);
    setText(soundLabel, `SFX: ${sound}${status}`);
  }
  const soundChanged = () => { previous(); update(); };
  sounds.changed = soundChanged;
  const unsubscribe = skins.subscribeLoaded(update);
  update();
  return () => {
    unsubscribe();
    if (sounds.changed === soundChanged) sounds.changed = previous;
  };
}
