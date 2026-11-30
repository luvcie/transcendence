import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { levelToVolume, volumeToLevel } from "./audio-volume";
import { setupMusic } from "./music-settings";
import type { SoundPreferences, SoundState } from "./sound-state";
import { RangeField } from "./ui/range-field";
import { SwitchField } from "./ui/switch-field";
import type { ZenMusic } from "./zen-music";

type SoundAudio = Pick<SoundPreferences, "enabled" | "volume">;

function VolumeField(props: { id: string; label: string; volume: number; onChange: (volume: number) => void }) {
  return <RangeField class="u-mt-[12px]" id={props.id} label={props.label} min={0} max={150}
    value={Math.round(volumeToLevel(props.volume) * 100)} valueText={`${Math.round(props.volume * 100)}%`}
    onChange={level => props.onChange(levelToVolume(level / 100))} />;
}

export function mountAudioSettings(
  host: HTMLElement,
  music: ZenMusic,
  sounds: SoundState,
  syncMusic: () => void,
  setSoundsEnabled: (enabled: boolean) => void,
) {
  const [musicView, setMusicView] = createSignal({ ...music.preferences, message: music.message });
  const [soundView, setSoundView] = createSignal<SoundAudio>({
    enabled: sounds.preferences.enabled,
    volume: sounds.preferences.volume,
  });
  const musicControls = setupMusic(music, setMusicView, syncMusic);
  const unmount = render(() => <>
    <h2>Music</h2>
    <SwitchField id="music-enabled" label="Enable Zen music" checked={musicView().enabled}
      description="Plays during Zen only. Music pauses with your game." onChange={musicControls.setEnabled} />
    <VolumeField id="music-volume" label="Music volume" volume={musicView().volume} onChange={musicControls.setVolume} />
    <p id="music-note" class="hint" role="status">{musicView().message}</p>
    <h2>Sound effects</h2>
    <SwitchField id="sounds-enabled" label="Enable sound effects" checked={soundView().enabled} onChange={setSoundsEnabled} />
    <VolumeField id="sound-volume" label="Sound effects volume" volume={soundView().volume}
      onChange={volume => sounds.configure({ volume })} />
  </>, host);

  return {
    refreshSounds({ enabled, volume }: SoundAudio) { setSoundView({ enabled, volume }); },
    dispose() { musicControls.dispose(); unmount(); },
  };
}
