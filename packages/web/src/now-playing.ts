import { setHidden, setText } from "./dom-update";
import type { Music } from "./music";
import type { MusicTrack } from "./music-library";
import "./now-playing.css";

export function mountNowPlaying(panel: HTMLElement, music: Pick<Music, "preferences" | "current" | "unavailable">) {
  const desktop = matchMedia("(pointer: fine) and (hover: hover) and (min-width: 1024px) and (min-height: 640px)");
  const image = panel.querySelector("img")!;
  const title = panel.querySelector("strong")!;
  let active = false;
  let displayed: { id: string; title: string; cover?: string; kind: MusicTrack["kind"] } | null = null;

  function refresh() {
    const { enabled, volume, cdPosition, showNowPlaying } = music.preferences;
    if (panel.dataset.position !== cdPosition) panel.dataset.position = cdPosition;
    const track = active && showNowPlaying && desktop.matches && enabled && volume > 0 && !music.unavailable ? music.current : null;
    setHidden(panel, !track);
    if (!track) { displayed = null; return; }
    if (
      displayed &&
      track.id === displayed.id &&
      track.title === displayed.title &&
      track.cover === displayed.cover &&
      track.kind === displayed.kind
    ) return;
    displayed = { id: track.id, title: track.title, cover: track.cover, kind: track.kind };
    setText(title, track.title);
    title.title = track.title;
    panel.dataset.kind = track.kind;
    image.hidden = !track.cover;
    if (track.cover) image.src = track.cover;
    else image.removeAttribute("src");
  }

  image.onerror = () => { image.hidden = true; };
  desktop.addEventListener("change", refresh);
  return {
    refresh,
    setActive(value: boolean) { active = value; refresh(); },
    dispose() {
      desktop.removeEventListener("change", refresh);
      image.onerror = null;
      panel.hidden = true;
    },
  };
}
