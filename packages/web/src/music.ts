import type { fetchExternalFile } from "./external-file";
import {
  DEFAULT_PLAYLISTS, LEGACY_MUSIC_LIBRARY_KEY, MAX_USER_TRACKS, MUSIC_LIBRARY_STORAGE_KEY, MUSIC_MODES,
  hasTrack, musicLibrary, parseMusicLibrary, parseYoutubeId,
  type MusicLibrary, type MusicMode, type SavedMusicLibrary,
} from "./music-library";
import { updatePreferences, withPreferenceLock } from "./preference-storage";
import { fetchYoutubeTitle, YouTubeMusic } from "./youtube-music";
import { type MusicPreferences, ZenMusic } from "./zen-music";

export class Music {
  changed = () => {};
  library: MusicLibrary;
  private saved = parseMusicLibrary(null);
  private zen: ZenMusic;
  private youtube: YouTubeMusic;
  private mode?: MusicMode;
  private playing = false;
  private trackId?: string;
  private note: string;

  private readLibrary = (raw: string | null) => parseMusicLibrary(raw ?? this.storage().getItem(LEGACY_MUSIC_LIBRARY_KEY));

  constructor(audio: () => AudioContext, private storage: () => Pick<Storage, "getItem" | "setItem">,
    host: HTMLElement, fetchFile?: typeof fetchExternalFile) {
    this.zen = new ZenMusic(audio, storage, fetchFile);
    this.note = this.zen.message;
    this.zen.changed = () => { if (this.player === this.zen) this.report(this.zen.message); };
    this.youtube = new YouTubeMusic(host, () => this.report(this.youtube.message || "Music settings are saved on this device."));
    try { this.saved = this.readLibrary(storage().getItem(MUSIC_LIBRARY_STORAGE_KEY)); }
    catch { this.note = "Saved music could not be loaded. Using defaults."; }
    this.library = musicLibrary(this.saved);
  }

  get preferences() { return this.zen.preferences; }
  get message() {
    return this.preferences.volume > 1 && this.current?.kind === "youtube" ? `${this.note} YouTube volume is limited to 100%.` : this.note;
  }
  get current() {
    return this.library.tracks.find(track => track.id === this.trackId) ?? null;
  }

  private pickTrack() {
    if (!this.mode) return;
    const pool = this.library.playlists[this.mode];
    // Keep the current song through pauses, retries and edits to other playlists.
    if (this.trackId && pool.includes(this.trackId)) return;
    this.trackId = pool.length > 1 ? pool[Math.floor(Math.random() * pool.length)] : pool[0];
  }

  get unavailable() {
    return this.current?.kind === "youtube" && !!this.youtube.message;
  }
  private get player() { return this.current?.kind === "youtube" ? this.youtube : this.zen; }

  private report(message: string) {
    this.note = message;
    this.changed();
  }

  configure(value: Partial<MusicPreferences>, persist = true) {
    const saving = this.zen.configure(value, persist);
    this.youtube.setVolume(this.preferences.volume * 100);
    this.changed();
    if (this.playing) {
      if (value.enabled) void this.prepare(this.mode!);
      void this.setPlaying(true);
    }
    return saving;
  }

  prepare(mode: MusicMode) {
    if (mode !== this.mode) {
      if (this.mode) this.release();
      this.mode = mode;
      this.pickTrack();
      this.changed();
    }
    if (!this.preferences.enabled) return;
    const track = this.current;
    if (!track) return;
    if (track.kind === "zen") return this.zen.prepare();
    // A slow or blocked iframe must never delay starting or resuming a game.
    this.youtube.setVolume(this.preferences.volume * 100);
    void this.youtube.prepare(track.videoId);
  }

  setPlaying(playing: boolean) {
    this.playing = !!this.mode && playing;
    if (!this.current) return;
    return this.player.setPlaying(this.playing && this.preferences.enabled && this.preferences.volume > 0);
  }

  release() {
    this.playing = false;
    this.player.release();
    this.mode = undefined;
    this.trackId = undefined;
    this.changed();
  }

  private async update(change: (library: SavedMusicLibrary) => SavedMusicLibrary): Promise<boolean> {
    try {
      return await withPreferenceLock(MUSIC_LIBRARY_STORAGE_KEY, () => {
        const { preferences, saved } = updatePreferences(this.storage, MUSIC_LIBRARY_STORAGE_KEY, this.readLibrary, this.saved, change);
        const previous = this.current;
        const player = this.player;
        this.saved = preferences;
        this.library = musicLibrary(preferences);
        this.pickTrack();
        if (previous?.id !== this.current?.id) {
          if (previous) player.release();
          if (this.playing && this.current) {
            void this.prepare(this.mode!);
            void this.setPlaying(true);
          }
        }
        this.report(saved ? "Music library saved on this device." : "Music library changes apply only to this session.");
        return true;
      });
    } catch (error) {
      this.report((error as Error).message);
      return false;
    }
  }

  setTrack(mode: MusicMode, id: string, choice: boolean | "only") {
    return this.update(library => {
      if (!hasTrack(library, id)) throw new Error("Track unavailable.");
      const list = library.playlists[mode];
      if (choice === list.includes(id)) return library;
      const next = choice === "only" ? [id] : choice ? [...list, id] : list.filter(track => track !== id);
      return { ...library, playlists: { ...library.playlists, [mode]: next } };
    });
  }

  setAllTracks(mode: MusicMode, selected: boolean) {
    return this.update(library => {
      const ids = selected ? musicLibrary(library).tracks.map(track => track.id) : [];
      return { ...library, playlists: { ...library.playlists, [mode]: ids } };
    });
  }

  reorderTracks(order: readonly string[]) {
    return this.update(library => {
      const current = musicLibrary(library).order;
      if (order.length !== current.length || new Set(order).size !== current.length
        || !order.every(id => current.includes(id))) {
        throw new Error("Track unavailable.");
      }
      if (order.every((id, index) => id === current[index])) return library;
      return { ...library, order: [...order] };
    });
  }

  resetPlaylist(mode: MusicMode) {
    return this.update(library => ({
      ...library, playlists: { ...library.playlists, [mode]: DEFAULT_PLAYLISTS[mode] },
    }));
  }

  async add(link: string, modes: readonly MusicMode[] = ["marathon"]): Promise<boolean> {
    const videoId = parseYoutubeId(link);
    if (!videoId) { this.report("Paste a YouTube video link."); return false; }
    const check = (library: SavedMusicLibrary) => {
      if (hasTrack(library, videoId)) return "That track is already in your library.";
      if (library.tracks.length >= MAX_USER_TRACKS) return "The library is full. Remove a track first.";
    };
    const error = check(this.saved);
    if (error) { this.report(error); return false; }
    const title = await fetchYoutubeTitle(videoId);
    return this.update(library => {
      const error = check(library);
      if (error) throw new Error(error);
      const playlists = { ...library.playlists };
      for (const mode of MUSIC_MODES) {
        if (modes.includes(mode)) playlists[mode] = [...playlists[mode], videoId];
      }
      return {
        playlists,
        tracks: [...library.tracks, { videoId, title }],
        ...(library.order ? { order: [videoId, ...library.order] } : {}),
      };
    });
  }

  remove(id: string) {
    return this.update(library => {
      const tracks = library.tracks.filter(track => track.videoId !== id);
      if (tracks.length === library.tracks.length) throw new Error("Only added tracks can be removed.");
      const playlists = { ...library.playlists };
      for (const mode of MUSIC_MODES) {
        if (!playlists[mode].includes(id)) continue;
        const remaining = playlists[mode].filter(track => track !== id);
        playlists[mode] = remaining.length ? remaining : DEFAULT_PLAYLISTS[mode];
      }
      return {
        playlists,
        tracks,
        ...(library.order ? { order: library.order.filter(track => track !== id) } : {}),
      };
    });
  }
}
