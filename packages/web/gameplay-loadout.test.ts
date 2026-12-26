import { expect, mock, test } from "bun:test";
import { mountGameplayLoadout } from "./src/gameplay-loadout";
import type { SkinState } from "./src/skin-state";
import type { SoundState } from "./src/sound-state";

test("gameplay loadout follows the active skin and sound status without replacing settings updates", () => {
  const skin = { textContent: "" }, soundLabel = { textContent: "" };
  const root = { querySelector: (selector: string) => selector === "[data-skin]" ? skin : soundLabel };
  let skinChanged = () => {};
  const unsubscribe = mock(() => {}), previous = mock(() => {});
  const skins = { loaded: undefined as { def: { label: string } } | undefined,
    subscribeLoaded: (fn: () => void) => { skinChanged = fn; return unsubscribe; } };
  const sounds = { preferences: { active: "silent", enabled: true, volume: 0.5, customs: [] },
    loaded: undefined as { failed: number } | undefined, message: "", changed: previous };
  const dispose = mountGameplayLoadout(root as unknown as HTMLElement, skins as unknown as SkinState, sounds as unknown as SoundState);
  expect(skin.textContent).toBe("Skin: Classic");
  expect(soundLabel.textContent).toBe("SFX: Silent");
  skins.loaded = { def: { label: "Purple" } }; skinChanged();
  expect(skin.textContent).toBe("Skin: Purple");
  expect(soundLabel.textContent).toBe("SFX: Silent");
  sounds.preferences.active = "ice-only"; sounds.message = "Loading Ice only…"; sounds.changed();
  expect(soundLabel.textContent).toBe("SFX: Ice only (loading)");
  sounds.loaded = { failed: 0 }; sounds.changed();
  expect(soundLabel.textContent).toBe("SFX: Ice only");
  sounds.loaded = { failed: 1 }; sounds.changed();
  expect(soundLabel.textContent).toBe("SFX: Ice only (some unavailable)");
  sounds.loaded = undefined; sounds.message = "Error. Using silence; retry."; sounds.changed();
  expect(soundLabel.textContent).toBe("SFX: Ice only (unavailable)");
  sounds.preferences.enabled = false; sounds.changed();
  expect(soundLabel.textContent).toBe("SFX: Ice only (muted)");
  expect(previous).toHaveBeenCalledTimes(5);
  dispose();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(sounds.changed).toBe(previous);
});
