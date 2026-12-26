import type { Music } from "./music";
import type { MusicPreferences } from "./zen-music";

export function setupMusic(
  music: Pick<Music, "preferences" | "message" | "changed" | "configure">,
  render: (snapshot: MusicPreferences & { message: string }) => void,
  sync: () => void,
) {
  function refresh() {
    render({ ...music.preferences, message: music.message });
  }

  music.changed = refresh;
  refresh();
  return {
    setEnabled(enabled: boolean) { music.configure({ enabled }); sync(); },
    setVolume(volume: number) { music.configure({ volume }); sync(); },
    dispose() { music.changed = () => {}; },
  };
}
