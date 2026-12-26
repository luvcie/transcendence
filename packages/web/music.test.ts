import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { Music } from "./src/music";
import {
  BUILTIN_TRACKS, DEFAULT_PLAYLISTS, DEFAULT_TRACKS, LEGACY_MUSIC_LIBRARY_KEY, MAX_USER_TRACKS, MUSIC_LIBRARY_STORAGE_KEY, parseMusicLibrary, parseYoutubeId,
} from "./src/music-library";
import { fetchYoutubeTitle, YouTubeMusic } from "./src/youtube-music";
import { mountNowPlaying } from "./src/now-playing";
import { MUSIC_STORAGE_KEY } from "./src/zen-music";
import { Element, FakeDocument } from "./test-dom";

const videoId = "aB_12-34567";
const link = `https://youtu.be/${videoId}`;
const track = { videoId, title: "Test track" };

test("only supported YouTube links yield an 11-character video ID", () => {
  for (const url of [` ${link}?t=30 `, `youtu.be/${videoId}/`, `youtube.com/watch?list=X&v=${videoId}`,
    `https://www.youtube.com/shorts/${videoId}?si=x`, `https://m.youtube.com/embed/${videoId}/`]) {
    expect(parseYoutubeId(url)).toBe(videoId);
  }
  for (const url of ["", videoId, "https://youtube.com/watch", "https://youtu.be/1234", `${link}a`, `${link}/extra`,
    `https://youtu.be.evil.org/${videoId}`, `https://user@youtu.be/${videoId}`, `https://evil.org/watch?v=${videoId}`,
    `ftp://youtu.be/${videoId}`, `https://youtube.com/channel/${videoId}`, "https://youtu.be/1234567890!"]) {
    expect(parseYoutubeId(url)).toBeNull();
  }
});

test("saved music is all-or-nothing and cannot override built-ins or inject covers", () => {
  const valid = { selected: videoId, tracks: [track] };
  const migrated = parseMusicLibrary(JSON.stringify(valid));
  expect(migrated).toEqual({ tracks: [track], playlists: {
    zen: [videoId], sprint: [videoId], marathon: [...DEFAULT_PLAYLISTS.marathon, videoId],
  } });
  expect(parseMusicLibrary(JSON.stringify(migrated))).toEqual(migrated);
  expect(parseMusicLibrary(JSON.stringify({ selected: "zen", tracks: [] })).playlists.sprint).toEqual(["zen"]);
  const ordered = { ...migrated, order: ["zen", videoId] };
  expect(parseMusicLibrary(JSON.stringify(ordered))).toEqual(ordered);
  for (const order of [["gone"], ["zen", "zen"], "zen"]) {
    expect(parseMusicLibrary(JSON.stringify({ ...migrated, order }))).toEqual(migrated);
  }
  for (const raw of [null, "{", "null", ...[
    { ...migrated, playlists: { ...migrated.playlists, zen: ["gone"] } },
    { ...migrated, playlists: { ...migrated.playlists, sprint: [videoId, videoId] } },
    { ...migrated, playlists: { marathon: [], zen: [] } },
    { ...valid, order: ["zen"] },
    {}, { tracks: [] }, { selected: 0, tracks: [] }, { ...valid, selected: "gone" }, { ...valid, extra: true },
    ...[[null], [track, track], [{ ...track, videoId: DEFAULT_TRACKS.sprint }], [{ ...track, videoId: "invalid" }],
      [{ ...track, title: " " }], [{ ...track, title: 2 }], [{ ...track, cover: "https://example.org" }],
      Array.from({ length: 21 }, (_, i) => ({ videoId: String(i).padStart(11, "0"), title: "Test" })),
    ].map(tracks => ({ tracks, selected: null })),
  ].map(data => JSON.stringify(data))]) {
    expect(parseMusicLibrary(raw)).toEqual({ playlists: DEFAULT_PLAYLISTS, tracks: [] });
  }
});

const globals = ["window", "document", "location", "matchMedia"];
const originals = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
afterEach(() => {
  globals.forEach((name, i) => {
    if (originals[i]) Object.defineProperty(globalThis, name, originals[i]!);
    else Reflect.deleteProperty(globalThis, name);
  });
  mock.restore();
});

function fixture() {
  const document = Object.assign(new FakeDocument(), { head: new FakeDocument().root });
  const host = document.root as unknown as HTMLElement;
  const players: Player[] = [];
  class Player {
    playVideo = mock(() => {});
    pauseVideo = mock(() => {});
    loadVideoById = mock((_options: { videoId: string; startSeconds: number }) => {});
    seekTo = mock((_seconds: number, _allow?: boolean) => {});
    setVolume = mock((_volume: number) => {});
    destroy = mock(() => {});
    currentTime = 0;
    getCurrentTime() { return this.currentTime; }
    getDuration() { return 1540; }
    getPlayerState = mock(() => -1);
    constructor(private slot: Element, readonly options: {
      videoId: string; width: number; height: number; playerVars: { start?: number } & Record<string, unknown>;
      events: { onReady(): void; onAutoplayBlocked(): void; onStateChange(e: { data: number }): void; onError(e: { data: number }): void };
    }) { players.push(this); }
    getIframe() { return this.slot; }
  }
  const window: { YT?: { Player: typeof Player }; onYouTubeIframeAPIReady?: () => void } = { YT: { Player } };
  const desktop = Object.assign(new EventTarget(), { matches: false });
  Object.assign(globalThis, { document, window, location: document.location, matchMedia: () => desktop });
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem(key: string, value: string) { values.set(key, value); } };
  const source = { connect() {}, disconnect() {}, start: mock(() => {}), stop: mock(() => {}) };
  const audio = mock(() => ({
    state: "running", currentTime: 0, decodeAudioData: async () => ({}), createBufferSource: () => source,
    createGain: () => ({ connect() {}, disconnect() {}, gain: { setTargetAtTime() {} } }),
  }) as unknown as AudioContext);
  const createMusic = () => new Music(audio, () => storage, host, async () => new ArrayBuffer(1));
  return { document, window, host, desktop, players, Player, createMusic, storage, source, audio };
}

test("the case follows solo playback, music preferences, availability and desktop changes until teardown", async () => {
  const { createMusic, document, desktop, players } = fixture();
  const music = createMusic();
  const panel = document.querySelector("#now-playing");
  const view = mountNowPlaying(panel as unknown as HTMLElement, music);
  music.changed = view.refresh;
  await music.prepare("zen");
  music.setPlaying(true);
  view.setActive(true);
  expect(panel.hidden).toBe(true);
  desktop.matches = true;
  desktop.dispatchEvent(new Event("change"));
  expect(panel.hidden).toBe(false);
  expect(panel.querySelector("strong").textContent).toBe("Dani Fey - Zen");
  expect(panel.querySelector("img").hidden).toBe(true);
  music.configure({ showNowPlaying: false });
  expect(panel.hidden).toBe(true);
  expect(createMusic().preferences.showNowPlaying).toBe(false);
  music.configure({ showNowPlaying: true });
  expect(panel.hidden).toBe(false);
  await music.setTrack("zen", DEFAULT_TRACKS.sprint, "only");
  expect(panel.querySelector("img")).toHaveProperty("src", `https://i.ytimg.com/vi/${DEFAULT_TRACKS.sprint}/hqdefault.jpg`);
  expect(panel.querySelector("img").hidden).toBe(false);
  await Promise.resolve();
  players[0].options.events.onAutoplayBlocked();
  expect(panel.hidden).toBe(true);
  players[0].options.events.onStateChange({ data: 1 });
  expect(panel.hidden).toBe(false);
  music.configure({ enabled: false });
  expect(panel.hidden).toBe(true);
  music.configure({ enabled: true, volume: 0 });
  expect(panel.hidden).toBe(true);
  music.configure({ volume: 0.5 });
  expect(panel.hidden).toBe(false);
  view.setActive(false);
  expect(panel.hidden).toBe(true);
  view.setActive(true);
  view.dispose();
  desktop.dispatchEvent(new Event("change"));
  expect(panel.hidden).toBe(true);
});

test("iframe API loads once and a release before readiness prevents late player creation", async () => {
  const { window, document, host, Player, players } = fixture();
  delete window.YT;
  const player = new YouTubeMusic(host, () => {});
  const first = player.prepare(videoId);
  player.release();
  const second = player.prepare(DEFAULT_TRACKS.sprint);
  expect(document.head.children).toHaveLength(1);
  expect(document.head.children[0]).toHaveProperty("src", "https://www.youtube.com/iframe_api");
  window.YT = { Player };
  window.onYouTubeIframeAPIReady!();
  await Promise.all([first, second]);
  expect(players).toHaveLength(1);
  expect(players[0].options.videoId).toBe(DEFAULT_TRACKS.sprint);
  player.release();
});

test("YouTube plays in a hidden background iframe, clamps volume, retries blocked autoplay, and pauses/resumes", async () => {
  const { document, host, players } = fixture();
  const player = new YouTubeMusic(host, () => {});
  expect(host.hidden).toBe(true);
  expect(host.inert).toBe(true);
  expect(host.getAttribute("aria-hidden")).toBe("true");
  expect(host.className).toContain("u-opacity-0");
  expect(host.className).toContain("u-pointer-events-none");
  player.setVolume(240);
  await player.prepare(videoId);
  player.setPlaying(true);
  const yt = players[0];
  expect(host.hidden).toBe(false);
  expect(yt.getIframe()).toHaveProperty("tabIndex", -1);
  expect(yt.options).toMatchObject({ videoId, width: 200, height: 200,
    playerVars: { enablejsapi: 1, playsinline: 1, origin: document.location.origin } });
  const events = yt.options.events;
  events.onReady();
  expect(yt.setVolume).toHaveBeenLastCalledWith(100);
  expect(yt.playVideo).toHaveBeenCalledTimes(1);
  events.onAutoplayBlocked();
  expect(player.message).toContain("Press a key or click");
  document.dispatchEvent(new Event("keydown"));
  expect(yt.playVideo).toHaveBeenCalledTimes(2);
  events.onStateChange({ data: 1 });
  expect(player.message).toBe("");
  player.setVolume(-1);
  expect(yt.setVolume).toHaveBeenLastCalledWith(0);
  player.setVolume(36.8);
  expect(yt.setVolume).toHaveBeenLastCalledWith(37);
  player.setPlaying(false);
  expect(yt.pauseVideo).toHaveBeenCalledTimes(1);
  player.setPlaying(true);
  player.setPlaying(true);
  expect(yt.playVideo).toHaveBeenCalledTimes(3);
  document.hidden = true;
  player.setPlaying(false);
  player.setPlaying(true);
  expect(yt.playVideo).toHaveBeenCalledTimes(3);
  player.release();
  events.onReady();
  expect(yt.destroy).toHaveBeenCalledTimes(1);
  expect(players).toHaveLength(1);
  expect(host.hidden).toBe(true);
});

test("YouTube retries in place at the last playing time even if error 5 reports zero", async () => {
  const { host, players } = fixture();
  const player = new YouTubeMusic(host, () => {});
  await player.prepare(videoId);
  player.setPlaying(true);
  const yt = players[0];
  const events = yt.options.events;
  events.onReady();
  const timer = spyOn(globalThis, "setInterval");
  events.onStateChange({ data: 1 });
  yt.currentTime = 48.75;
  const sample = timer.mock.calls[0][0] as () => void;
  sample();
  yt.currentTime = 0;
  events.onError({ data: 5 });
  expect(yt.loadVideoById).toHaveBeenCalledWith({ videoId, startSeconds: 48.75 });
  expect(yt.destroy).not.toHaveBeenCalled();
  expect(player.message).toBe("");
  events.onStateChange({ data: 3 });
  expect(yt.seekTo).not.toHaveBeenCalled();
  events.onStateChange({ data: 1 });
  expect(yt.seekTo).toHaveBeenCalledWith(48.75, true);
  const resumed = timer.mock.calls[1][0] as () => void;
  yt.currentTime = 87.6;
  resumed();
  yt.currentTime = 0.3;
  resumed();
  expect(yt.seekTo).toHaveBeenLastCalledWith(87.6, true);
  player.release();
});

test("error 5 leaves advancing audio alone but retries immediately when playback stops", async () => {
  const { host, players } = fixture();
  const player = new YouTubeMusic(host, () => {});
  await player.prepare(videoId);
  player.setPlaying(true);
  const yt = players[0];
  const events = yt.options.events;
  events.onReady();
  yt.getPlayerState.mockReturnValue(1);
  events.onStateChange({ data: 1 });
  const timer = spyOn(globalThis, "setTimeout");
  yt.currentTime = 48;
  events.onError({ data: 5 });
  yt.currentTime = 48.25;
  const check = timer.mock.calls[0][0] as () => void;
  check();
  expect(yt.loadVideoById).not.toHaveBeenCalled();
  expect(yt.destroy).not.toHaveBeenCalled();
  events.onError({ data: 5 });
  expect(yt.loadVideoById).not.toHaveBeenCalled();
  events.onStateChange({ data: -1 });
  expect(yt.loadVideoById).toHaveBeenCalledWith({ videoId, startSeconds: 48.25 });
  player.release();
});

test("YouTube rebuilds on a repeated failure, ignores old callbacks and only loops at the end", async () => {
  const { host, players } = fixture();
  const player = new YouTubeMusic(host, () => {});
  await player.prepare(videoId);
  player.setPlaying(true);
  const first = players[0];
  first.options.events.onReady();
  first.currentTime = 45.7;
  first.options.events.onError({ data: 5 });
  expect(first.loadVideoById).toHaveBeenCalledWith({ videoId, startSeconds: 45.7 });
  first.currentTime = 0.1;
  first.options.events.onError({ data: 5 });
  expect(first.destroy).toHaveBeenCalledTimes(1);
  expect(player.message).toBe("");
  expect(players).toHaveLength(2);
  const second = players[1];
  expect(second.options.playerVars.start).toBe(46);
  first.options.events.onError({ data: 150 });
  expect(player.message).toBe("");
  second.options.events.onReady();
  expect(second.playVideo).toHaveBeenCalledTimes(1);
  second.currentTime = 113.2;
  second.options.events.onStateChange({ data: 0 });
  expect(second.loadVideoById).toHaveBeenCalledWith({ videoId, startSeconds: 113.2 });
  expect(second.seekTo).not.toHaveBeenCalled();
  second.currentTime = 1539.7;
  second.options.events.onStateChange({ data: 0 });
  expect(second.seekTo).toHaveBeenCalledWith(0, true);
  expect(second.playVideo).toHaveBeenCalledTimes(2);
  second.options.events.onStateChange({ data: 3 });
  second.currentTime = 0;
  second.options.events.onStateChange({ data: 1 });
  expect(second.seekTo).toHaveBeenCalledTimes(1);
  player.release();
});

test("YouTube stops retrying without progress but a new attempt keeps the album position", async () => {
  const { host, players } = fixture();
  const player = new YouTubeMusic(host, () => {});
  await player.prepare(videoId);
  player.setPlaying(true);
  const first = players[0];
  first.options.events.onReady();
  first.currentTime = 427.2;
  const timer = spyOn(globalThis, "setTimeout");
  first.options.events.onError({ data: 5 });
  const retry = timer.mock.calls[0][0] as () => void;
  retry();
  players[1].options.events.onReady();
  players[1].options.events.onError({ data: 5 });
  players[2].options.events.onReady();
  players[2].options.events.onError({ data: 5 });
  expect(player.message).toContain("unavailable");
  expect(players).toHaveLength(3);
  await player.prepare(videoId);
  expect(players[3].options.playerVars.start).toBe(427);
  player.release();
});

test("a paused retry stays silent and release discards its position", async () => {
  const { host, players } = fixture();
  const player = new YouTubeMusic(host, () => {});
  await player.prepare(videoId);
  player.setPlaying(true);
  players[0].options.events.onReady();
  players[0].currentTime = 59.9;
  player.setPlaying(false);
  players[0].options.events.onError({ data: 5 });
  expect(players[0].loadVideoById).not.toHaveBeenCalled();
  expect(players[1].options.playerVars.start).toBe(60);
  players[1].options.events.onReady();
  expect(players[1].playVideo).not.toHaveBeenCalled();
  player.setPlaying(true);
  expect(players[1].playVideo).toHaveBeenCalledTimes(1);
  player.release();
  await player.prepare(DEFAULT_TRACKS.sprint);
  expect(players[2].options.playerVars.start).toBeUndefined();
  player.release();
});

test.each([101, 150])("YouTube embedding error %i stays silent and switching to Zen still works", async code => {
  const { createMusic, audio, source, players, host } = fixture();
  const music = createMusic();
  music.configure({ enabled: false });
  await music.prepare("sprint");
  music.setPlaying(true);
  expect(players).toHaveLength(0);
  music.configure({ enabled: true, volume: 1.5 });
  await Promise.resolve();
  expect(music.current?.id).toBe("aa-uF8b_9ZU");
  expect(audio).not.toHaveBeenCalled();
  const yt = players[0];
  yt.options.events.onReady();
  expect(yt.setVolume).toHaveBeenLastCalledWith(100);
  expect(music.message).toContain("100%");
  expect(yt.playVideo).toHaveBeenCalledTimes(1);
  yt.options.events.onError({ data: code });
  expect(yt.destroy).toHaveBeenCalledTimes(1);
  expect(music.message).toContain("unavailable");
  expect(music.unavailable).toBe(true);
  expect(host.hidden).toBe(true);
  await music.setTrack("sprint", "zen", "only");
  await music.setPlaying(true);
  expect(source.start).toHaveBeenCalledTimes(1);
  expect(music.unavailable).toBe(false);
  expect(host.hidden).toBe(true);
  yt.options.events.onError({ data: code });
  expect(music.message).not.toContain("unavailable");
  await music.resetPlaylist("sprint");
  expect(source.stop).toHaveBeenCalledTimes(1);
  expect(players).toHaveLength(2);
  music.release();
  expect(music.current).toBeNull();
});

test("added tracks persist separately, override either mode when selected and revert to defaults on removal", async () => {
  const { createMusic, storage } = fixture();
  const music = createMusic();
  const changed = music.changed = mock(() => {});
  const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ title: " Test track " }));
  expect(music.library.tracks).toHaveLength(8);
  expect(music.library.tracks[0]).toEqual({ id: "zen", title: "Dani Fey - Zen", kind: "zen" });
  expect(await music.add("bad")).toBe(false);
  expect(await music.add(`https://youtu.be/${DEFAULT_TRACKS.sprint}`)).toBe(false);
  expect(await music.remove("zen")).toBe(false);
  expect(await music.setTrack("zen", "unknown", true)).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  expect(await music.add(link)).toBe(true);
  expect(music.library.playlists.marathon).toContain(videoId);
  expect(music.library.tracks.at(-1)).toEqual({ ...track, id: videoId, kind: "youtube", cover: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` });
  expect(await music.add(link)).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
  const url = new URL(String(fetch.mock.calls[0][0]));
  expect(url.origin + url.pathname).toBe("https://www.youtube.com/oembed");
  expect(url.searchParams.get("url")).toBe(`https://www.youtube.com/watch?v=${videoId}`);
  expect(await music.setTrack("zen", videoId, "only")).toBe(true);
  expect(await music.setTrack("sprint", videoId, "only")).toBe(true);
  expect(changed).toHaveBeenCalled();
  expect(storage.getItem(MUSIC_STORAGE_KEY)).toBeNull();
  expect(JSON.parse(storage.getItem(MUSIC_LIBRARY_STORAGE_KEY)!)).toEqual({ playlists: music.library.playlists, tracks: [track] });
  const restored = createMusic();
  for (const mode of ["zen", "sprint"] as const) {
    await restored.prepare(mode);
    expect(restored.current?.id).toBe(videoId);
  }
  expect(await restored.remove(videoId)).toBe(true);
  expect(restored.library.playlists).toEqual(DEFAULT_PLAYLISTS);
  expect(restored.current?.id).toBe(DEFAULT_TRACKS.sprint);
  expect(restored.library.tracks).toEqual(BUILTIN_TRACKS);
  await restored.prepare("zen");
  expect(restored.current?.id).toBe(DEFAULT_TRACKS.zen);
});

test("title lookup falls back to the video ID and concurrent additions respect the 20-track cap", async () => {
  const { storage, createMusic } = fixture();
  const fetch = spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  expect(await fetchYoutubeTitle(videoId)).toBe(videoId);
  fetch.mockResolvedValueOnce(Response.json({ title: " " }));
  expect(await fetchYoutubeTitle(videoId)).toBe(videoId);
  const tracks = Array.from({ length: MAX_USER_TRACKS - 1 }, (_, i) => ({ videoId: String(i).padStart(11, "0"), title: "Test" }));
  storage.setItem(LEGACY_MUSIC_LIBRARY_KEY, JSON.stringify({ selected: null, tracks }));
  const music = createMusic();
  expect(await Promise.all([music.add(link), music.add("youtu.be/12345678901")])).toEqual([true, false]);
  expect(music.library.tracks.at(-1)?.title).toBe(videoId);
  expect(music.library.tracks).toHaveLength(BUILTIN_TRACKS.length + MAX_USER_TRACKS);
  expect(await music.add("youtu.be/12345678902")).toBe(false);
  expect(music.message).toContain("full");
});

test("blocked storage keeps added tracks usable for this session", async () => {
  const { storage, createMusic } = fixture();
  storage.setItem = () => { throw new Error("quota"); };
  spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 403 }));
  const music = createMusic();
  expect(await music.add(link)).toBe(true);
  expect(await music.setTrack("zen", videoId, "only")).toBe(true);
  expect(music.library.playlists.zen).toEqual([videoId]);
  expect(music.message).toContain("session");
});

test("marathon shuffles the rest of the library and keeps zen and sprint songs to their modes", async () => {
  const { createMusic } = fixture();
  const music = createMusic();
  const picks = new Set<string>();
  const random = spyOn(Math, "random");
  for (const roll of [0, 0.99]) {
    random.mockReturnValue(roll);
    music.release();
    await music.prepare("marathon");
    picks.add(music.current!.id);
  }
  expect(picks).toEqual(new Set(["XBeyULbgE0Y", "i833NPIx4l4"]));
  expect(picks.has(DEFAULT_TRACKS.zen) || picks.has(DEFAULT_TRACKS.sprint)).toBe(false);
  random.mockRestore();
  music.release();
  await music.setTrack("sprint", "zen", "only");
  await music.prepare("marathon");
  expect(music.current?.id).not.toBe("zen");
  music.release();
  await music.prepare("zen");
  expect(music.current?.id).toBe("zen");
});

test("destinations, shuffle and silence are independent and stable through pauses and edits", async () => {
  const { createMusic, players } = fixture();
  const music = createMusic();
  spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ title: "Test track" }));
  await music.add(link, ["zen", "sprint"]);
  expect(music.library.playlists.marathon).toEqual(DEFAULT_PLAYLISTS.marathon);
  const random = spyOn(Math, "random").mockReturnValue(0.99);
  await music.prepare("sprint");
  music.setPlaying(true);
  expect(music.current?.id).toBe(videoId);
  random.mockReturnValue(0);
  music.setPlaying(false);
  await music.prepare("sprint");
  music.setPlaying(true);
  await music.setTrack("marathon", videoId, "only");
  await music.setTrack("zen", videoId, false);
  expect(music.current?.id).toBe(videoId);
  expect(players).toHaveLength(1);
  expect(players[0].destroy).not.toHaveBeenCalled();
  await music.setTrack("sprint", videoId, "only");
  await music.setTrack("sprint", videoId, false);
  expect(players[0].destroy).toHaveBeenCalledTimes(1);
  expect(music.current).toBeNull();
  const restored = createMusic();
  await restored.prepare("sprint");
  expect(restored.current).toBeNull();
  await restored.prepare("marathon");
  expect(restored.current?.id).toBe(videoId);
  await restored.prepare("zen");
  expect(restored.current?.id).toBe(DEFAULT_TRACKS.zen);
  await music.resetPlaylist("sprint");
  expect(music.current?.id).toBe(DEFAULT_TRACKS.sprint);
  expect(music.library.playlists.marathon).toEqual([videoId]);
  music.release();
  restored.release();
});

test("a library-only addition does not change any playlist", async () => {
  const { createMusic } = fixture();
  spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ title: "Test track" }));
  const music = createMusic();
  expect(await music.add(link, [])).toBe(true);
  expect(createMusic().library.playlists).toEqual(DEFAULT_PLAYLISTS);
  expect(createMusic().library.tracks.at(-1)?.id).toBe(videoId);
});

test("first playlist edit preserves the old library and migrates both the override and Marathon+ pool", async () => {
  const { storage, createMusic } = fixture();
  const old = JSON.stringify({ selected: videoId, tracks: [track] });
  storage.setItem(LEGACY_MUSIC_LIBRARY_KEY, old);
  const music = createMusic();
  expect(music.library.playlists.zen).toEqual([videoId]);
  await music.resetPlaylist("zen");
  expect(storage.getItem(LEGACY_MUSIC_LIBRARY_KEY)).toBe(old);
  const restored = createMusic();
  expect(restored.library.playlists).toEqual({
    zen: [DEFAULT_TRACKS.zen], sprint: [videoId], marathon: [...DEFAULT_PLAYLISTS.marathon, videoId],
  });
  expect(restored.library.tracks.at(-1)?.id).toBe(videoId);
});

test("setAllTracks selects or clears all tracks and reorderTracks persists custom order without interrupting playback", async () => {
  const { createMusic, players } = fixture();
  const music = createMusic();
  spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ title: "Test track" }));
  await music.add(link, []);
  await music.prepare("sprint");
  music.setPlaying(true);
  expect(music.current?.id).toBe(DEFAULT_TRACKS.sprint);

  expect(await music.setAllTracks("sprint", true)).toBe(true);
  expect(music.library.playlists.sprint).toHaveLength(BUILTIN_TRACKS.length + 1);
  expect(music.current?.id).toBe(DEFAULT_TRACKS.sprint);
  expect(players).toHaveLength(1);
  expect(players[0].destroy).not.toHaveBeenCalled();

  const custom = [...music.library.order].reverse();
  expect(await music.reorderTracks(["bad"])).toBe(false);
  expect(await music.reorderTracks(custom)).toBe(true);
  expect(music.library.order).toEqual(custom);
  expect(players[0].destroy).not.toHaveBeenCalled();

  expect(await music.remove(videoId)).toBe(true);
  expect(music.library.order).toEqual(custom.filter(id => id !== videoId));

  expect(await music.setAllTracks("sprint", false)).toBe(true);
  expect(music.library.playlists.sprint).toEqual([]);
  expect(music.current).toBeNull();

  const restored = createMusic();
  expect(restored.library.order).toEqual(custom.filter(id => id !== videoId));
  expect(restored.library.playlists.sprint).toEqual([]);
  music.release();
});

test("now-playing redraws when title, cover or kind changes on the same track object and recovers cover after hiding", () => {
  const { document, desktop } = fixture();
  desktop.matches = true;
  const panel = document.querySelector("#now-playing");
  const current: { id: string; title: string; kind: "zen" | "youtube"; videoId?: string; cover?: string } = {
    id: videoId, title: `YouTube (${videoId})`, kind: "youtube", videoId, cover: "https://example.test/cover-1.jpg",
  };
  const fakeMusic = {
    preferences: { enabled: true, volume: 0.5, cdPosition: "bottom-left" as const, showNowPlaying: true },
    current: current as Music["current"],
    unavailable: false,
  };
  const view = mountNowPlaying(panel as unknown as HTMLElement, fakeMusic);
  view.setActive(true);
  expect(panel.querySelector("strong").textContent).toBe(`YouTube (${videoId})`);
  expect(panel.querySelector("img")).toHaveProperty("src", "https://example.test/cover-1.jpg");
  expect(panel.querySelector("img").hidden).toBe(false);

  // Mutating the same track object updates title and cover on refresh.
  current.title = "Resolved Title";
  current.cover = "https://example.test/cover-2.jpg";
  view.refresh();
  expect(panel.querySelector("strong").textContent).toBe("Resolved Title");
  expect(panel.querySelector("strong").title).toBe("Resolved Title");
  expect(panel.querySelector("img")).toHaveProperty("src", "https://example.test/cover-2.jpg");

  // Hiding clears cached track state so a previously errored cover retries when re-shown.
  (panel.querySelector("img").onerror as () => void)();
  expect(panel.querySelector("img").hidden).toBe(true);
  view.setActive(false);
  expect(panel.hidden).toBe(true);
  view.setActive(true);
  expect(panel.hidden).toBe(false);
  expect(panel.querySelector("img").hidden).toBe(false);
  view.dispose();
});
