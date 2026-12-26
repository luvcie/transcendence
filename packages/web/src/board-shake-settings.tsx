import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { loadDisplaySetting, saveDisplaySetting } from "./settings";
import { RangeField } from "./ui/range-field";
import { SwitchField } from "./ui/switch-field";

const enabledKey = "42tris.boardShake";
const strengthKey = "42tris.boardShakeStrength";
const clearKey = "42tris.jstrisClearShake";

export function mountBoardShakeSettings(host: HTMLElement, onClearStrength: (percent: number) => void) {
  const note = document.querySelector<HTMLElement>("#display-note")!;
  function savedPercent(key: string, fallback: number) {
    const saved = loadDisplaySetting(key, note);
    const value = saved?.trim() ? Number(saved) : NaN;
    return Number.isInteger(value) && value >= 0 && value <= 100 ? value : fallback;
  }
  const [enabled, setEnabled] = createSignal(loadDisplaySetting(enabledKey, note) !== "false", { name: "boardShakeEnabled" });
  const [strength, setStrength] = createSignal(savedPercent(strengthKey, 50), { name: "boardShakeStrength" });
  const [clearStrength, setClearStrength] = createSignal(savedPercent(clearKey, 100), { name: "jstrisClearShakeStrength" });
  onClearStrength(clearStrength());

  const dispose = render(() => <>
    <SwitchField id="board-shake" label="Board shake" checked={enabled()}
      description="Shake the playfield on hard drops and when garbage lands." onChange={value => {
        setEnabled(value);
        saveDisplaySetting(enabledKey, String(value), note);
      }} />
    <RangeField class="u-mt-[12px]" id="board-shake-strength" label="Board shake strength" min={0} max={100}
      value={strength()} valueText={`${strength()}%`} onChange={value => {
        setStrength(value);
        saveDisplaySetting(strengthKey, String(value), note);
      }} />
    <RangeField class="u-mt-[12px]" id="jstris-clear-shake-strength" label="Jstris+ line clear shake" min={0} max={100}
      value={clearStrength()} valueText={`${clearStrength()}%`} onChange={value => {
        setClearStrength(value);
        onClearStrength(value);
        saveDisplaySetting(clearKey, String(value), note);
      }} />
  </>, host);

  return { strength: () => enabled() ? strength() : 0, dispose };
}
