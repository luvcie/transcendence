export type MusicTrack = {
  id: string;
  title: string;
  cover?: string;
} & ({ kind: "zen"; videoId?: never } | { kind: "youtube"; videoId: string });

export const MUSIC_MODES = ["marathon", "sprint", "zen"] as const;
export type MusicMode = typeof MUSIC_MODES[number];
type Playlists = Record<MusicMode, readonly string[]>;

export interface MusicLibrary {
  readonly tracks: readonly MusicTrack[];
  readonly playlists: Playlists;
  readonly order: readonly string[];
}

export const MUSIC_LIBRARY_STORAGE_KEY = "42tris.music-library.v2";
export const LEGACY_MUSIC_LIBRARY_KEY = "42tris.music-library.v1";
export const MAX_USER_TRACKS = 20;
export const DEFAULT_TRACKS = { zen: "zen", sprint: "aa-uF8b_9ZU" } as const;
const VIDEO_ID = /^[\w-]{11}$/;

function youtubeTrack(videoId: string, title: string): MusicTrack {
  return { id: videoId, kind: "youtube", title, videoId, cover: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` };
}

export const BUILTIN_TRACKS: readonly MusicTrack[] = [
  { id: "zen", kind: "zen", title: "Dani Fey - Zen" },
  youtubeTrack("XBeyULbgE0Y", "[2000] PurpleCherry & DeepClassic - Porta Fortuna"),
  youtubeTrack("Kf4ETGeg_5U", "[1998] Hyper Beroove - Kizuna"),
  youtubeTrack("TAyG-PbuLyg", "[2000] Apple Project — Eternal Wind Final Edition"),
  youtubeTrack("_xDL_hxPH40", "[2000] Little Wing — かののね"),
  youtubeTrack(DEFAULT_TRACKS.sprint, "[2002] DJ Technetium - 鍵テクノ 完全版"),
  youtubeTrack("CgsXpHG3nFc", "[2007] CarrotWine - Yggdrasill Leaf"),
  youtubeTrack("i833NPIx4l4", "Moon. (PC-95)"),
];

export function parseYoutubeId(link: string): string | null {
  try {
    const text = link.trim();
    const url = new URL(text.includes("://") ? text : `https://${text}`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
    let id: string | undefined | null;
    if (url.hostname === "youtu.be") id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    else if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) {
      id = url.pathname === "/watch" ? url.searchParams.get("v")
        : /^\/(?:shorts|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    }
    return id && VIDEO_ID.test(id) ? id : null;
  } catch { return null; }
}

export interface SavedMusicLibrary {
  playlists: Playlists;
  tracks: { videoId: string; title: string }[];
  order?: string[];
}

export const DEFAULT_PLAYLISTS: Playlists = {
  zen: [DEFAULT_TRACKS.zen],
  sprint: [DEFAULT_TRACKS.sprint],
  marathon: BUILTIN_TRACKS.map(track => track.id).filter(id => id !== DEFAULT_TRACKS.zen && id !== DEFAULT_TRACKS.sprint),
};

export function hasTrack(library: SavedMusicLibrary, id: string) {
  return BUILTIN_TRACKS.some(track => track.id === id) || library.tracks.some(track => track.videoId === id);
}

export function parseMusicLibrary(raw: string | null): SavedMusicLibrary {
  const defaults = { playlists: DEFAULT_PLAYLISTS, tracks: [] };
  if (raw === null) return defaults;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return defaults;
    const keys = Object.keys(data);
    if (!Array.isArray(data.tracks) || data.tracks.length > MAX_USER_TRACKS) return defaults;
    const ids = new Set(BUILTIN_TRACKS.map(track => track.id));
    const tracks: SavedMusicLibrary["tracks"] = [];
    for (const track of data.tracks) {
      if (!track || Object.keys(track).length !== 2 || typeof track.videoId !== "string" || !VIDEO_ID.test(track.videoId) || ids.has(track.videoId)
        || typeof track.title !== "string" || !track.title.trim()) return defaults;
      ids.add(track.videoId);
      tracks.push({ videoId: track.videoId, title: track.title.trim().slice(0, 200) });
    }
    if ("selected" in data) {
      if (keys.length !== 2) return defaults;
      // Previously a single selection applied to both modes and every added track joined Marathon+.
      if (data.selected !== null && !ids.has(data.selected)) return defaults;
      return { tracks, playlists: {
        zen: [data.selected ?? DEFAULT_TRACKS.zen],
        sprint: [data.selected ?? DEFAULT_TRACKS.sprint],
        marathon: [...DEFAULT_PLAYLISTS.marathon, ...tracks.map(track => track.videoId)],
      } };
    }
    const hasOrder = "order" in data;
    if (keys.length !== (hasOrder ? 3 : 2) || !("playlists" in data)) return defaults;
    const lists = data.playlists;
    if (!lists || typeof lists !== "object" || Array.isArray(lists) || Object.keys(lists).length !== MUSIC_MODES.length) return defaults;
    for (const mode of MUSIC_MODES) {
      const list = lists[mode];
      if (!Array.isArray(list) || list.length > ids.size || new Set(list).size !== list.length
        || !list.every(id => typeof id === "string" && ids.has(id))) return defaults;
    }
    // A bad display order should never discard the tracks or their mode assignments.
    if (!Array.isArray(data.order) || data.order.length > ids.size || new Set(data.order).size !== data.order.length
      || !data.order.every((id: unknown) => typeof id === "string" && ids.has(id))) return { playlists: lists, tracks };
    return { playlists: lists, tracks, order: data.order };
  } catch { return defaults; }
}

export function musicLibrary(saved: SavedMusicLibrary): MusicLibrary {
  const tracks = [...BUILTIN_TRACKS, ...saved.tracks.map(({ videoId, title }) => youtubeTrack(videoId, title))];
  const fallback = [...saved.tracks.map(track => track.videoId), ...BUILTIN_TRACKS.map(track => track.id)];
  const order = [...new Set([...(saved.order ?? []), ...fallback])];
  return { playlists: saved.playlists, tracks, order };
}
