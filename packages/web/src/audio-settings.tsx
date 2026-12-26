import { render } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { levelToVolume, volumeToLevel } from "./audio-volume";
import type { Music } from "./music";
import { BUILTIN_TRACKS, MAX_USER_TRACKS, MUSIC_MODES, type MusicLibrary, type MusicMode } from "./music-library";
import { setupMusic } from "./music-settings";
import type { SoundPreferences, SoundState } from "./sound-state";
import { Button } from "./ui/button";
import { CheckboxField } from "./ui/checkbox-field";
import { RangeField } from "./ui/range-field";
import { SwitchField } from "./ui/switch-field";
import { TextField } from "./ui/text-field";
import { parseCdPosition } from "./zen-music";

type SoundAudio = Pick<SoundPreferences, "enabled" | "volume">;

function VolumeField(props: { id: string; label: string; volume: number; onChange: (volume: number) => void }) {
  return <RangeField class="u-mt-[12px]" id={props.id} label={props.label} min={0} max={150}
    value={Math.round(volumeToLevel(props.volume) * 100)} valueText={`${Math.round(props.volume * 10000) / 100}%`}
    onChange={level => props.onChange(levelToVolume(level / 100))} />;
}

const modeNames = { marathon: "Marathon+", sprint: "Sprint", zen: "Zen" };
const BUILTIN_IDS = new Set(BUILTIN_TRACKS.map(track => track.id));

interface DragState {
  id: string;
  from: number;
  target: number;
  offsetY: number;
  height: number;
}

function TrackLibrary(props: { music: Music; library: MusicLibrary; message: string }) {
  const [link, setLink] = createSignal("", { name: "youtubeLink" });
  const [adding, setAdding] = createSignal(false, { name: "addingTrack" });
  const [destinations, setDestinations] = createSignal<MusicMode[]>(["marathon"], { name: "trackDestinations" });
  const [mode, setMode] = createSignal<MusicMode>("marathon", { name: "editedPlaylist" });
  const [drag, setDrag] = createSignal<DragState | null>(null, { name: "trackDrag" });
  const playlist = () => props.library.playlists[mode()];
  const orderedTracks = createMemo(() => {
    const byId = new Map(props.library.tracks.map(track => [track.id, track]));
    return props.library.order.map(id => byId.get(id)!);
  }, { name: "orderedTracks" });
  const allSelected = () => playlist().length === props.library.tracks.length;
  let heading!: HTMLElement;
  let list!: HTMLUListElement;
  let dragAbort: AbortController | undefined;

  onSettled(() => () => dragAbort?.abort());

  function moveTrack(from: number, target: number) {
    const ids = [...props.library.order];
    const [moved] = ids.splice(from, 1);
    ids.splice(target, 0, moved);
    return props.music.reorderTracks(ids);
  }

  function startDrag(id: string, from: number, event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || dragAbort) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLButtonElement;
    const { pointerId, clientY: startY } = event;
    handle.setPointerCapture(pointerId);
    const dialog = list.closest("dialog")!;
    const startScroll = dialog.scrollTop;
    const bounds = dialog.getBoundingClientRect();
    const rects = Array.from(list.children, row => row.getBoundingClientRect());
    const item = rects[from];
    const controller = dragAbort = new AbortController();
    const { signal } = controller;
    let clientY = startY;
    let target = from;
    let frame = 0;

    function update() {
      const delta = clientY - startY + dialog.scrollTop - startScroll;
      const offsetY = Math.max(rects[0].top - item.top, Math.min(rects[rects.length - 1].bottom - item.bottom, delta));
      // Cross each neighbor's midpoint with the leading edge, even for wrapped titles.
      target = from;
      for (const [index, rect] of rects.entries()) {
        const middle = rect.top + rect.height / 2;
        if (index < from && item.top + offsetY < middle) target--;
        if (index > from && item.bottom + offsetY > middle) target++;
      }
      setDrag({ id, from, target, offsetY, height: item.height });
    }

    function scroll() {
      frame = 0;
      const speed = clientY < bounds.top + 36 ? -10 : clientY > bounds.bottom - 36 ? 10 : 0;
      const previous = dialog.scrollTop;
      if (!speed || (speed < 0 && target === 0) || (speed > 0 && target === rects.length - 1)) return;
      dialog.scrollTop += speed;
      if (dialog.scrollTop !== previous) frame = requestAnimationFrame(scroll);
    }

    function finish(commit: boolean) {
      controller.abort();
      dragAbort = undefined;
      setDrag(null);
      if (commit && target !== from && props.library.order[from] === id) void moveTrack(from, target);
    }

    signal.addEventListener("abort", () => cancelAnimationFrame(frame));
    handle.addEventListener("pointermove", move => {
      if (move.pointerId !== pointerId) return;
      clientY = move.clientY;
      update();
      if (!frame) frame = requestAnimationFrame(scroll);
    }, { signal });
    dialog.addEventListener("scroll", update, { signal });
    handle.addEventListener("pointerup", up => {
      if (up.pointerId !== pointerId) return;
      clientY = up.clientY;
      update();
      finish(true);
    }, { signal });
    handle.addEventListener("lostpointercapture", e => { if (e.pointerId === pointerId) finish(false); }, { signal });
    window.addEventListener("blur", () => finish(false), { signal });
    dialog.addEventListener("close", () => finish(false), { signal });
    window.addEventListener("keydown", key => {
      if (key.key !== "Escape") return;
      key.stopPropagation();
      key.preventDefault();
      finish(false);
    }, { capture: true, signal });
  }

  async function moveWithKeys(index: number, event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const next = event.key === "ArrowUp" ? index - 1 : index + 1;
    if (dragAbort || next < 0 || next >= props.library.order.length) return;
    const handle = event.currentTarget as HTMLButtonElement;
    await moveTrack(index, next);
    handle.focus();
    handle.scrollIntoView({ block: "nearest" });
  }

  function rowTransform(index: number) {
    const state = drag();
    if (!state) return undefined;
    if (index === state.from) return `translateY(${state.offsetY}px)`;
    if (state.from < state.target && index > state.from && index <= state.target) return `translateY(${-state.height}px)`;
    if (state.target < state.from && index >= state.target && index < state.from) return `translateY(${state.height}px)`;
    return undefined;
  }

  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (adding()) return;
    const submitted = link();
    const modes = destinations();
    setAdding(true);
    try {
      const added = await props.music.add(submitted, modes);
      if (added && link() === submitted) {
        setLink("");
        if (modes.length && !modes.includes(mode())) setMode(modes[0]);
      }
    } finally {
      setAdding(false);
    }
  }

  return <section id="music-library" aria-labelledby="music-library-title">
    <h2 id="music-library-title" tabindex="-1" ref={element => { heading = element; }}
      class="u-flex u-items-baseline u-justify-between u-gap-[8px]">
      Music library
      <span class="hint u-font-normal">{props.library.tracks.length - BUILTIN_TRACKS.length}/{MAX_USER_TRACKS} added</span>
    </h2>
    <form novalidate onSubmit={add}>
      <TextField name="youtube-link" type="url" label="YouTube link" autocomplete="off" value={link()}
        onChange={setLink} />
      <div class="music-destinations" role="group" aria-label="Add to playlists">
        <span class="hint">Add to</span>
        <For each={MUSIC_MODES}>
          {target => <CheckboxField id={`add-to-${target}`} preference={target} checked={destinations().includes(target)}
            onChange={checked => setDestinations(previous => checked ? [...previous, target] : previous.filter(m => m !== target))}>
            {modeNames[target]}
          </CheckboxField>}
        </For>
        <Button type="submit" disabled={adding()}>{destinations().length ? "Add track" : "Save to library"}</Button>
      </div>
    </form>
    <p id="music-note" class="hint" role="status">{adding() ? "Looking up track…" : props.message}</p>
    <h2>Playlists</h2>
    <p class="hint">Choose a mode, then check the tracks you want. Use Only to pick a single track. Drag the handles to change the display order across all modes.</p>
    <div class="music-modes" role="group" aria-label="Edit playlist">
      <For each={MUSIC_MODES}>
        {target => <Button aria-pressed={mode() === target ? "true" : "false"} onClick={() => setMode(target)}>
          {modeNames[target]} ({props.library.playlists[target].length})
        </Button>}
      </For>
    </div>
    <div class="music-summary">
      <span class="hint" role="status">{playlist().length === 0 ? `Music is off for ${modeNames[mode()]}.`
        : playlist().length === 1 ? `Always plays the checked track in ${modeNames[mode()]}.`
        : `Picks one checked track at random when you enter ${modeNames[mode()]}.`}</span>
      <div class="music-summary-actions">
        <Button disabled={allSelected()} aria-label={`Select all tracks in ${modeNames[mode()]}`}
          onClick={() => { void props.music.setAllTracks(mode(), true); }}>
          Select all
        </Button>
        <Button disabled={playlist().length === 0} aria-label={`Clear ${modeNames[mode()]} playlist`}
          onClick={() => { void props.music.setAllTracks(mode(), false); }}>
          Clear
        </Button>
        <Button aria-label={`Reset ${modeNames[mode()]} playlist`} onClick={() => { void props.music.resetPlaylist(mode()); }}>
          Reset
        </Button>
      </div>
    </div>
    <ul ref={element => { list = element; }} class={["u-m-0 u-p-0 u-list-none", { "is-dragging": !!drag() }]}
      aria-label={`${modeNames[mode()]} playlist`}>
      <For each={orderedTracks()} keyed={track => track.id}>
        {(track, index) => <li class={{ "is-dragging": drag()?.id === track().id }}
          style={{ transform: rowTransform(index()) }}>
          <button type="button" class="u-control-focus music-drag-handle"
            aria-label={`Reorder ${track().title}`} aria-keyshortcuts="ArrowUp ArrowDown" title="Drag or press Up/Down arrows to reorder"
            onPointerDown={event => startDrag(track().id, index(), event)}
            onKeyDown={event => moveWithKeys(index(), event)}>
            <svg aria-hidden="true" width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
              <circle cx="3" cy="3" r="1.4" /><circle cx="9" cy="3" r="1.4" />
              <circle cx="3" cy="8" r="1.4" /><circle cx="9" cy="8" r="1.4" />
              <circle cx="3" cy="13" r="1.4" /><circle cx="9" cy="13" r="1.4" />
            </svg>
          </button>
          <div class="music-track-toggle">
            <CheckboxField id={`playlist-${track().id}`} preference={mode()} checked={playlist().includes(track().id)}
              onChange={checked => { void props.music.setTrack(mode(), track().id, checked); }}>
              {track().title}
            </CheckboxField>
          </div>
          <div class="music-track-actions">
            <Button aria-label={`Only play ${track().title} in ${modeNames[mode()]}`}
              onClick={() => { void props.music.setTrack(mode(), track().id, "only"); }}>Only</Button>
            <Show when={!BUILTIN_IDS.has(track().id)}>
              <Button aria-label={`Remove ${track().title} from library`} onClick={() => {
                void props.music.remove(track().id);
                heading.focus();
              }}>Remove from library</Button>
            </Show>
          </div>
        </li>}
      </For>
    </ul>
  </section>;
}

export function mountAudioSettings(
  host: HTMLElement,
  music: Music,
  sounds: SoundState,
  syncMusic: () => void,
  setSoundsEnabled: (enabled: boolean) => void,
  refreshNowPlaying: () => void,
) {
  const [musicView, setMusicView] = createSignal({ ...music.preferences, message: music.message, library: music.library },
    { name: "musicSettings" });
  const [soundView, setSoundView] = createSignal<SoundAudio>({
    enabled: sounds.preferences.enabled,
    volume: sounds.preferences.volume,
  });
  const musicControls = setupMusic(music, snapshot => {
    setMusicView({ ...snapshot, library: music.library });
    refreshNowPlaying();
  }, syncMusic);
  const unmount = render(() => <>
    <h2>Music</h2>
    <SwitchField id="music-enabled" label="Enable music" checked={musicView().enabled}
      description="Plays during Zen, Sprint and Marathon+. Music pauses with your game." onChange={musicControls.setEnabled} />
    <VolumeField id="music-volume" label="Music volume" volume={musicView().volume} onChange={musicControls.setVolume} />
    <SwitchField id="show-now-playing" label="Show now playing" checked={musicView().showNowPlaying}
      description="Show the CD case and track title during play on desktop."
      onChange={showNowPlaying => { music.configure({ showNowPlaying }); }} />
    <label class="u-flex u-flex-wrap u-items-center u-justify-between u-gap-[8px]
      u-border-t u-border-t-solid u-border-t-ui-divider u-py-[14px]">
      CD case position
      <select class="u-control-focus disabled:u-opacity-50 u-min-h-[44px] u-px-[10px] u-bg-ui-control u-text-ui-text
        u-border u-border-solid u-border-ui-control-border" value={musicView().cdPosition} disabled={!musicView().showNowPlaying}
        onChange={event => music.configure({ cdPosition: parseCdPosition(event.currentTarget.value) })}>
        <option value="bottom-left">Bottom left</option>
        <option value="top-right">Top right</option>
        <option value="top-left">Top left</option>
      </select>
    </label>
    <h2>Sound effects</h2>
    <SwitchField id="sounds-enabled" label="Enable sound effects" checked={soundView().enabled} onChange={setSoundsEnabled} />
    <VolumeField id="sound-volume" label="Sound effects volume" volume={soundView().volume}
      onChange={volume => sounds.configure({ volume })} />
    <TrackLibrary music={music} library={musicView().library} message={musicView().message} />
  </>, host);

  return {
    refreshSounds({ enabled, volume }: SoundAudio) { setSoundView({ enabled, volume }); },
    dispose() { musicControls.dispose(); unmount(); },
  };
}
