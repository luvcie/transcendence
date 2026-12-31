import { describe, expect, spyOn, test } from "bun:test";
import { Game, INITIAL_FINESSE, INITIAL_STATS, Input, Piece, type LockResult } from "@42tris/core";
import { BUILTIN_SOUNDS } from "./src/sound-catalog";
import { clearClips, comboClip, parseSoundPack, soundUrl, soundUrls, type SoundClip, type SoundPack } from "./src/sound-pack";
import { SoundPlayer, type LoadedSounds } from "./src/sound-player";
import { ExternalFileCache, fetchExternalFile } from "./src/external-file";
import { MAX_CUSTOM_SOUNDS } from "./src/sound-files";
import { parseSoundPreferences, resolveSound, SoundState } from "./src/sound-state";
import { GameSounds } from "./src/game-sounds";
import { snapshotDisplay } from "./src/game-display";
import { setupSettingsTabs } from "./src/skin-settings";
import { Singleplayer } from "./src/singleplayer";
import { fakeFileCache } from "./test-file-cache";

const a = "https://example.com/a.ogg", b = "https://example.com/b.ogg", c = "https://example.com/c.ogg";
const pack: SoundPack = { name: "Test", move: a, rotate: b, harddrop: c, lock: a, hold: b };
function loaded(pack: SoundPack): LoadedSounds { return { pack, buffers: new Map(), failed: 0 }; }
function storage() {
  let raw: string | null = null;
  return { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function result(overrides: Partial<LockResult> = {}): LockResult {
  return { type: "lock", sequence: 1, atMs: 100, piece: Piece.I, rows: [36, 37, 38, 39], spin: "none", allClear: false,
    stats: { ...INITIAL_STATS, pieces: 1, combo: 0, lines: 4, chainLength: 1 }, finesse: INITIAL_FINESSE, attacks: [], ...overrides };
}

describe("sound pack compatibility", () => {
  test("catalog retains the Jstris+ and Eddie packs alongside TETR.IO+ exports", () => {
    expect(BUILTIN_SOUNDS.filter(def => !def.pack.tetrioPlus)).toHaveLength(35);
    expect(BUILTIN_SOUNDS.filter(def => def.pack.tetrioPlus)).toHaveLength(29);
    expect(new Set(BUILTIN_SOUNDS.map(def => def.id)).size).toBe(BUILTIN_SOUNDS.length);
    expect(BUILTIN_SOUNDS.find(def => def.id === "ice-only")?.label).toBe("Ice only");
    for (const def of BUILTIN_SOUNDS.filter(def => def.id !== "silent" && def.id !== "ice-only")) {
      expect(parseSoundPack(def.pack)).toEqual(def.pack);
      expect(soundUrls(def.pack).length).toBeGreaterThan(0);
      expect(def.source).toStartWith(def.pack.tetrioPlus ? "https://you.have.fail/tetrioplus/" : "https://github.com/");
    }
  });
  test("accepts all piece voices, null combo slots, and zero sprite spacing", () => {
    const parsed = parseSoundPack({ name: " Voices ", spawns: { I: a, O: b, T: c }, comboTones: [null, a, b] });
    expect(parsed.name).toBe("Voices");
    expect(parsed.spawns?.I).toBe(a);
    expect(comboClip(parsed, 0)).toBeUndefined();
    expect(comboClip(parsed, 100)).toEqual({ url: b });
    const sprite = parseSoundPack({ comboTones: { url: c, cnt: 3, duration: 1000, spacing: 0 } });
    expect(comboClip(sprite, 2)).toEqual({ url: c, offset: 2, duration: 1 });
    expect(comboClip(sprite, 20)).toEqual(comboClip(sprite, 2));
  });
  test("rejects unsafe URLs and malformed pack structures", () => {
    for (const url of ["http://example.com/a", "javascript:alert(1)", "data:audio/wav;base64,eA==", "https://u:p@example.com/a", "https://", "https://example.com/" + "x".repeat(2048)]) expect(() => soundUrl(url)).toThrow();
    for (const value of [null, [], {}, { move: 7 }, { scoring: [] }, { comboTones: [42] },
      { comboTones: { url: a, cnt: 2.5, duration: 100, spacing: 0 } },
      { move: a, specialScoring: { CLEAR4: [{ url: b, b2b: "yes" }] } }]) expect(() => parseSoundPack(value)).toThrow();
  });
  test("requires every condition, then chooses specificity and the highest matching combo", () => {
    const sounds = parseSoundPack({ scoring: { CLEAR4: a }, specialScoring: { CLEAR4: [
      { url: b, b2b: true, override: true }, { url: c, b2b: true, combo: 2, override: true },
      { url: a, b2b: true, combo: 5, override: true },
    ] } });
    expect(clearClips(sounds, result())).toEqual([{ url: a }]);
    expect(clearClips(sounds, result({ stats: { ...INITIAL_STATS, chainLength: 2, combo: 1 } }))).toEqual([{ url: b }]);
    expect(clearClips(sounds, result({ stats: { ...INITIAL_STATS, chainLength: 2, combo: 3 } }))).toEqual([{ url: c }]);
  });
  test("layers combo, all clear and special sounds while deduplicating repeated B2B clips", () => {
    const sounds = parseSoundPack({ b2b: b, comboTones: [null, c], scoring: { CLEAR4: a, PERFECT_CLEAR: c },
      specialScoring: { CLEAR4: [{ url: b, b2b: true }], TSPINORTETRIS: [{ url: b, b2b: true }] } });
    expect(clearClips(sounds, result({ allClear: true, stats: { ...INITIAL_STATS, chainLength: 2, combo: 1 } }))).toEqual([{ url: b }, { url: a }, { url: c }]);
  });
  test("all-spin rules do not replace the regular clear of a non-T piece", () => {
    const sounds = parseSoundPack({ scoring: { CLEAR2: a, TSPIN_DOUBLE: b }, specialScoring: { ALLSPIN: [{ url: c, b2b: false }] } });
    expect(clearClips(sounds, result({ piece: Piece.L, spin: "mini", rows: [38, 39] }))).toEqual([{ url: c }, { url: a }]);
    expect(clearClips(sounds, result({ piece: Piece.T, spin: "full", rows: [38, 39] }))).toEqual([{ url: b }]);
  });
});

describe("sound selection and storage", () => {
  test("imports a JSON link as a saved snapshot and reports malformed or missing files", async () => {
    const cache = fakeFileCache();
    const url = "https://example.com/sounds.json", invalid = "https://example.com/page";
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(pack)));
    try {
      const saved = storage();
      const state = new SoundState(() => saved, async next => loaded(next));
      expect(await state.add(url)).toBe(true);
      expect(state.preferences.customs[0]).toEqual({ url, pack });
      expect(cache.has(url)).toBe(false);
      expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
      const restored = new SoundState(() => saved, async next => loaded(next));
      expect(resolveSound(restored.preferences).pack).toEqual(pack);
      expect(fetch).toHaveBeenCalledTimes(1);
      fetch.mockResolvedValueOnce(new Response("Not found", { status: 404 }));
      expect(await state.add("https://example.com/missing.json")).toBe(false);
      expect(state.message).toContain("404");
      fetch.mockResolvedValueOnce(new Response("<html>Not JSON</html>"));
      expect(await state.add(invalid)).toBe(false);
      expect(state.message).toContain("Invalid JSON");
      expect(cache.has(invalid)).toBe(false);
      expect(state.preferences.active).toBe("custom:0");
      await state.remove(0);
      expect(cache.has(url)).toBe(false);
    } finally { fetch.mockRestore(); cache.restore(); }
  });
  test("validates persisted data, restores pasted JSON, and falls back on unknown ids", () => {
    const preferences = { active: "custom:0", enabled: false, volume: 0.3, customs: [{ pack }] };
    expect(parseSoundPreferences(JSON.stringify(preferences))).toEqual(preferences);
    expect(parseSoundPreferences(JSON.stringify({ ...preferences, volume: 2 })).volume).toBe(2);
    expect(parseSoundPreferences(JSON.stringify({ ...preferences, active: "missing" })).active).toBe("silent");
    for (const value of ["{", "null", JSON.stringify({ ...preferences, volume: 4 }), JSON.stringify({ ...preferences, customs: [{ pack: { move: "http://example.com" } }] })]) expect(parseSoundPreferences(value).active).toBe("silent");
  });
  test("newer selection wins over late success and late failure", async () => {
    for (const fail of [false, true]) {
      const pending = deferred<LoadedSounds>();
      const state = new SoundState(storage, next => next.name === "Tetrio Sound Pack" ? pending.promise : Promise.resolve(loaded(next)));
      const first = state.select("tetrio");
      await state.select("silent");
      if (fail) pending.reject(new Error("Late failure")); else pending.resolve(loaded(pack));
      await first;
      expect(state.preferences.active).toBe("silent");
      expect(state.loaded?.pack.name).toBe("Silent");
      expect(state.message).not.toContain("Late failure");
    }
  });
  test("failed or cancelled additions preserve the existing selection", async () => {
    const pending = deferred<LoadedSounds>();
    const state = new SoundState(storage, next => next.name === pack.name ? pending.promise : Promise.resolve(loaded(next)));
    const add = state.add(JSON.stringify(pack));
    await state.select("t99");
    pending.resolve(loaded(pack));
    expect(await add).toBe(false);
    expect(state.preferences.customs).toHaveLength(0);
    expect(state.preferences.active).toBe("t99");
    expect(await state.add('{"move":"javascript:alert(1)"}')).toBe(false);
    expect(state.preferences.active).toBe("t99");
  });
  test("custom packs persist, reject duplicates, and preserve selection when indexes shift", async () => {
    const saved = storage();
    const state = new SoundState(() => saved, async next => loaded(next));
    expect(await state.add(JSON.stringify(pack))).toBe(true);
    expect(await state.add(JSON.stringify(pack))).toBe(false);
    const second = { name: "Second", hold: c };
    expect(await state.add(JSON.stringify(second))).toBe(true);
    state.configure({ enabled: false });
    await state.remove(0);
    expect(state.preferences.active).toBe("custom:0");
    expect(state.preferences.enabled).toBe(false);
    expect(resolveSound(state.preferences).pack.name).toBe("Second");
    const restored = new SoundState(() => saved, async next => loaded(next));
    expect(restored.preferences).toEqual(state.preferences);
    await state.remove(0);
    expect(state.preferences.active).toBe("silent");
  });
  test("storage failures retain session settings and the custom-pack limit is enforced", async () => {
    const state = new SoundState(() => { throw new Error("Storage unavailable"); }, async next => loaded(next));
    for (let i = 0; i < MAX_CUSTOM_SOUNDS; i++) expect(await state.add(JSON.stringify({ name: String(i), move: a + i }))).toBe(true);
    expect(await state.add(JSON.stringify({ name: "Extra", move: b }))).toBe(false);
    expect(state.preferences.customs).toHaveLength(MAX_CUSTOM_SOUNDS);
    expect(state.loaded?.pack.name).toBe("11");
  });
});

describe("game sound integration", () => {
  test.each(["sprint", "zen"] as const)("%s finesse fault sound is opt-in while other sounds still play", mode => {
    const played: SoundClip[] = [];
    const trainingPack: SoundPack = { name: "Training", fault: a, harddrop: b };
    let enabled = false;
    const sounds = new GameSounds(() => trainingPack, clips => played.push(...clips), () => enabled);
    const solo = new Singleplayer(mode, 108, 0);
    let now = 250;
    solo.tick(now);
    sounds.observe(solo.game, solo.game);
    function fault() {
      for (const input of [Input.LeftDown, Input.LeftUp, Input.RightDown, Input.RightUp, Input.HardDrop]) {
        solo.apply(input, ++now);
        sounds.observe(solo.game, solo.game, input);
      }
    }
    fault();
    expect(solo.game.finesse.faults).toBe(1);
    expect(played).toEqual([{ url: b }]);
    enabled = true;
    sounds.observe(solo.game, solo.game);
    expect(played).toEqual([{ url: b }]);
    fault();
    expect(solo.game.finesse.faults).toBe(2);
    expect(played).toEqual([{ url: b }, { url: b }, { url: a }]);
    expect(trainingPack.fault).toBe(a);
  });
  test("only successful actions sound; held keys repeat and hard drops sound once", () => {
    const played: SoundClip[] = [];
    const sounds = new GameSounds(() => pack, clips => played.push(...clips));
    const game = new Game(42); game.setZen(true); game.tick(0);
    sounds.observe(game, game);
    game.apply(Input.LeftDown, 0); sounds.observe(game, game, Input.LeftDown);
    expect(played).toEqual([{ url: a }]);
    game.tick(200); sounds.observe(game, game);
    expect(played.length).toBeGreaterThan(1);
    game.apply(Input.LeftUp, 200); sounds.observe(game, game, Input.LeftUp);
    played.length = 0;
    game.apply(Input.HardDrop, 200); sounds.observe(game, game, Input.HardDrop);
    sounds.observe(game, game);
    expect(played).toEqual([{ url: c }]);
    played.length = 0;
    game.apply(Input.Hold, 200); sounds.observe(game, game, Input.Hold);
    game.apply(Input.Hold, 200); sounds.observe(game, game, Input.Hold);
    expect(played).toEqual([{ url: b }]);
  });
  test("checkpoint rollbacks do not repeat lock effects, and a new epoch can play again", () => {
    const played: SoundClip[] = [];
    const sounds = new GameSounds(() => pack, clips => played.push(...clips));
    const game = new Game(42); game.tick(0);
    const before = game.saveState();
    sounds.observe(snapshotDisplay(before), "round:0");
    game.apply(Input.HardDrop, 0);
    const after = game.saveState();
    sounds.observe(snapshotDisplay(after), "round:0", Input.HardDrop);
    sounds.observe(snapshotDisplay(before), "round:0");
    sounds.observe(snapshotDisplay(after), "round:0");
    expect(played).toEqual([{ url: c }]);
    sounds.observe(snapshotDisplay(before), "round:1");
    sounds.observe(snapshotDisplay(after), "round:1", Input.HardDrop);
    expect(played).toEqual([{ url: c }, { url: c }]);
  });
  test("ready/go and I-piece spawn voices work; missing harddrop falls back to lock", () => {
    const played: SoundClip[] = [];
    const sounds = new GameSounds(() => ({ name: "Voices", ready: a, go: b, spawns: { I: c }, lock: a }), clips => played.push(...clips));
    const game = new Game(42, 500, 5, undefined, 100);
    sounds.observe(game, game);
    expect(played).toEqual([{ url: a }]);
    game.tick(0); game.tick(100); game.piece = Piece.I;
    sounds.observe(game, game);
    expect(played).toEqual([{ url: a }, { url: b }, { url: c }]);
    played.length = 0;
    game.apply(Input.HardDrop, 100); sounds.observe(game, game, Input.HardDrop);
    expect(played[0]).toEqual({ url: a });
  });
});

describe("audio loading and playback", () => {
  test("rechecks the byte limit on cache hits and preserves entries at the count limit", async () => {
    const cache = fakeFileCache();
    const files = new ExternalFileCache("test", 1);
    const fetch = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("12345"));
    const load = (url: string, limit: number) => files.load(url, limit, new AbortController().signal, ({ bytes }) => bytes.byteLength);
    try {
      await expect(load(a, 4)).rejects.toThrow("too large");
      expect(cache.has(a)).toBe(false);
      expect(await load(a, 5)).toBe(5);
      expect(await load(b, 5)).toBe(5);
      expect(cache.has(a)).toBe(true);
      expect(cache.has(b)).toBe(false);
      await expect(load(a, 4)).rejects.toThrow("too large");
      expect(cache.has(a)).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally { fetch.mockRestore(); cache.restore(); }
  });
  test("loads files over the aggregate cache cap without saving them", async () => {
    const cache = fakeFileCache();
    const files = new ExternalFileCache("test bytes", 10, 8);
    const fetch = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("12345"));
    const load = (url: string) => files.load(url, 5, new AbortController().signal, ({ bytes }) => bytes.byteLength);
    try {
      expect(await load(a)).toBe(5);
      expect(await load(b)).toBe(5);
      expect(cache.has(a)).toBe(true);
      expect(cache.has(b)).toBe(false);
      await files.retain(() => [b]);
      expect(await load(b)).toBe(5);
      expect(cache.has(b)).toBe(true);
    } finally { fetch.mockRestore(); cache.restore(); }
  });
  test.each(["open", "put"] as const)("fetches when cache %s fails", async failure => {
    const cache = fakeFileCache(failure);
    const files = new ExternalFileCache("test", 1);
    const fetch = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("valid"));
    try {
      for (let i = 0; i < 2; i++) {
        expect(await files.load(a, 10, new AbortController().signal, ({ bytes }) => new TextDecoder().decode(bytes))).toBe("valid");
      }
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally { fetch.mockRestore(); cache.restore(); }
  });
  test("caps streamed files without trusting Content-Length", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(new Uint8Array(1025), { headers: { "Content-Length": "1" } }));
    try {
      await expect(fetchExternalFile(a, 1024, new AbortController().signal)).rejects.toThrow("too large");
    } finally { fetch.mockRestore(); }
  });
  function audio() {
    const started: number[][] = [];
    const sources: { stopped: boolean; playbackRate: { value: number }; buffer: AudioBuffer | null }[] = [];
    const buffer = { length: 48000, numberOfChannels: 1, duration: 10 } as AudioBuffer;
    const context = { state: "running", destination: {}, resume: async () => {},
      createGain: () => ({ gain: { value: 0 }, connect() {} }),
      decodeAudioData: async () => buffer,
      createBufferSource: () => {
        const source = { buffer: null, playbackRate: { value: 1 }, stopped: false, onended: null, connect() {}, disconnect() {}, start: (...args: number[]) => started.push(args), stop() { this.stopped = true; } };
        sources.push(source); return source;
      },
    } as unknown as AudioContext;
    return { context, started, sources };
  }
  test("Marathon ice sounds follow HP damage and destruction even across skipped frames", () => {
    const played: SoundClip[] = [];
    let enabled = true;
    const sounds = new GameSounds(() => enabled ? pack : undefined, clips => played.push(...clips));
    const counters = { frostWaves: 0, windupCount: 0, iceDamaged: 0, iceShattered: 0 };
    sounds.observeMarathon(counters);
    sounds.observeMarathon({ ...counters, iceDamaged: 1 });
    sounds.observeMarathon({ ...counters, iceDamaged: 1 });
    sounds.observeMarathon({ ...counters, iceDamaged: 1, iceShattered: 2 });
    sounds.observeMarathon({ ...counters, iceDamaged: 3, iceShattered: 3 });
    expect(played.map(clip => clip.url)).toEqual([
      "builtin:ice-damage", "builtin:ice-shatter", "builtin:ice-damage", "builtin:ice-shatter",
    ]);
    enabled = false;
    sounds.observeMarathon({ ...counters, iceDamaged: 4, iceShattered: 4 });
    enabled = true;
    sounds.observeMarathon({ ...counters, iceDamaged: 4, iceShattered: 4 });
    expect(played).toHaveLength(4);
    sounds.reset();
    sounds.observeMarathon({ ...counters, iceDamaged: 1 });
    expect(played).toHaveLength(5);
  });
  test("ice damage takes priority over overlapping line-clear effects", () => {
    const played: SoundClip[] = [];
    const icePack: SoundPack = { name: "test", lock: b, scoring: { CLEAR1: a } };
    const sounds = new GameSounds(() => icePack, clips => played.push(...clips));
    const initial = { frostWaves: 0, windupCount: 0, iceDamaged: 0, iceShattered: 0 };
    sounds.observeMarathon(initial);
    const iceHit = sounds.observeMarathon({ ...initial, iceDamaged: 1 });
    sounds.lock(result({ rows: [39] }), undefined, iceHit);
    expect(played.map(clip => clip.url)).toEqual(["builtin:ice-damage", b]);
    played.length = 0;
    sounds.lock(result({ rows: [39] }));
    expect(played.map(clip => clip.url)).toEqual([b, a]);
  });
  test("ice clips vary in pitch and recording, tolerate a missing file and respect volume", async () => {
    const { context, sources } = audio();
    const urls: string[] = [];
    context.decodeAudioData = async bytes => ({ duration: new Uint8Array(bytes)[0] } as AudioBuffer);
    const player = new SoundPlayer(() => context, async url => {
      if (url.endsWith("damage-22.ogg")) throw new Error("404");
      urls.push(url);
      return new Uint8Array([urls.length]).buffer;
    });
    await player.prepareIce();
    const damage = [{ url: "builtin:ice-damage" }], shatter = [{ url: "builtin:ice-shatter" }];
    const random = spyOn(Math, "random").mockReturnValue(0);
    try {
      player.play(damage, loaded(pack));
      random.mockReturnValue(0.99);
      player.play(damage, loaded(pack));
      player.play(shatter, loaded(pack));
      player.setVolume(0);
      player.play(shatter, loaded(pack));
    } finally { random.mockRestore(); }
    expect(sources.map(source => urls[source.buffer!.duration - 1])).toEqual([
      "/sounds/ice/damage-21.ogg", "/sounds/ice/damage-24.ogg", "/sounds/ice/shatter-9.ogg",
    ]);
    expect(sources[0].playbackRate.value).toBeCloseTo(0.96);
    expect(sources[1].playbackRate.value).toBeCloseTo(1.04);
  });
  test("restores linked and pasted packs offline and retains clips shared by saved packs", async () => {
    const cache = fakeFileCache(), saved = storage(), url = "https://example.com/linked.json";
    const linked = { name: "Linked", move: a, lock: b };
    const pasted = { name: "Pasted", rotate: a };
    const fetch = spyOn(globalThis, "fetch").mockImplementation(async request =>
      request === url ? Response.json(linked) : new Response(new Uint8Array([1])));
    const state = () => {
      const { context } = audio();
      const decode = context.decodeAudioData;
      context.decodeAudioData = bytes => decode(structuredClone(bytes, { transfer: [bytes] }));
      const player = new SoundPlayer(() => context);
      return new SoundState(() => saved, (pack, signal, mode) => player.load(pack, signal, mode));
    };
    try {
      const stale = state(), first = state();
      expect(await first.add(url)).toBe(true);
      await stale.configure({ volume: 0.25 });
      expect(cache.has(a)).toBe(true);
      expect(await stale.add(JSON.stringify(pasted))).toBe(true);
      await first.configure({ enabled: false });
      expect(state().preferences).toMatchObject({ active: "custom:1", volume: 0.25, enabled: false });
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(cache.has(url)).toBe(false);
      fetch.mockResolvedValueOnce(new Response("missing", { status: 404 }));
      expect(await stale.add("https://example.com/missing.json")).toBe(false);
      fetch.mockRejectedValue(new Error("offline"));

      const restored = state();
      await restored.select("custom:0", false);
      expect([...restored.loaded!.buffers.keys()].sort()).toEqual([a, b]);
      await restored.select("custom:1", false);
      expect([...restored.loaded!.buffers.keys()]).toEqual([a]);
      expect(fetch).toHaveBeenCalledTimes(4);
      await restored.remove(0);
      expect(cache.has(b)).toBe(false);
      expect(cache.has(a)).toBe(true);
      await restored.remove(0);
      expect(cache.has(a)).toBe(false);
    } finally { fetch.mockRestore(); cache.restore(); }
  });
  test("only persists clips accepted by decoding and by the playback budget", async () => {
    const cache = fakeFileCache();
    const { context } = audio();
    context.decodeAudioData = async bytes => {
      if (new Uint8Array(bytes)[0] === 1) throw new Error("Undecodable");
      return { length: 10 * 1024 * 1024, numberOfChannels: 1 } as AudioBuffer;
    };
    const player = new SoundPlayer(() => context, async url => new Uint8Array([url === c ? 1 : 0]).buffer);
    try {
      const loaded = await player.load(pack, new AbortController().signal, "import");
      expect(loaded.failed).toBe(2);
      expect(loaded.buffers.size).toBe(1);
      for (const url of [a, b, c]) expect(cache.has(url)).toBe(loaded.buffers.has(url));
    } finally { cache.restore(); }
  });
  test("counts previously cached clips toward the per-pack byte limit on reload", async () => {
    const cache = fakeFileCache();
    const urls = Array.from({ length: 5 }, (_, i) => `https://example.com/clip-${i}.ogg`);
    const bytes = new ArrayBuffer(8 * 1024 * 1024);
    const requests: string[] = [];
    const player = () => new SoundPlayer(() => audio().context, async url => { requests.push(url); return bytes; });
    const signal = new AbortController().signal;
    try {
      const full = { name: "Large pack", comboTones: urls };
      await player().load({ ...full, comboTones: urls.slice(0, 4) }, signal, "import");
      expect(urls.slice(0, 4).every(cache.has)).toBe(true);
      requests.length = 0;
      expect((await player().load(full, signal, "custom")).buffers.size).toBe(5);
      expect(requests).toEqual(urls.slice(4));
      expect(cache.has(urls[4])).toBe(false);
    } finally { cache.restore(); }
  });
  test("preloads each URL once, permits partial failures, and retries failed URLs", async () => {
    const { context } = audio();
    const requests: string[] = [];
    let fail = true;
    const player = new SoundPlayer(() => context, async url => { requests.push(url); if (url === b && fail) throw new Error("404"); return new ArrayBuffer(1); });
    const first = await player.load(pack, new AbortController().signal);
    expect(first.failed).toBe(1);
    expect(first.buffers.size).toBe(2);
    fail = false;
    expect((await player.load(pack, new AbortController().signal)).failed).toBe(0);
    expect(requests.filter(url => url === a)).toHaveLength(1);
    expect(requests.filter(url => url === b)).toHaveLength(2);
    const cancelled = new AbortController(); cancelled.abort();
    await expect(player.load(pack, cancelled.signal)).rejects.toThrow();
  });
  test("plays only the requested sprite segment and stops sources on mute or tab close", async () => {
    const { context, started, sources } = audio();
    const player = new SoundPlayer(() => context, async () => new ArrayBuffer(1));
    await player.preview([{ url: a, offset: 3, duration: 1 }]);
    expect(started).toEqual([[0, 3, 1]]);
    player.stop();
    expect(sources.every(source => source.stopped)).toBe(true);
    player.setVolume(0);
    await player.preview([{ url: b }]);
    expect(started).toHaveLength(1);
  });
});

test("settings tabs wrap across General, Skins, SFX, Audio and Backgrounds and reopening restores the active panel", () => {
  class Tab extends EventTarget {
    tabIndex = -1; attributes = new Map<string, string>(); focused = false;
    setAttribute(key: string, value: string) { this.attributes.set(key, value); }
    focus() { this.focused = true; }
  }
  const tabs = [new Tab(), new Tab(), new Tab(), new Tab(), new Tab()];
  const dialog = new EventTarget() as HTMLDialogElement;
  dialog.querySelectorAll = (() => tabs) as unknown as HTMLDialogElement["querySelectorAll"];
  const general = { hidden: false };
  const audio = { hidden: true };
  const original = globalThis.document;
  const panels = [false, false, false];
  Object.assign(globalThis, { document: { querySelector: (selector: string) => selector === "#settings-dialog" ? dialog
    : selector === "#settings-audio" ? audio : general } });
  try {
    const restore = setupSettingsTabs(() => {}, open => { panels[0] = open; }, open => { panels[1] = open; }, open => { panels[2] = open; });
    const left = new Event("keydown"); Object.defineProperty(left, "key", { value: "ArrowLeft" });
    tabs[0].dispatchEvent(left);
    expect(panels).toEqual([false, false, true]);
    expect(general.hidden).toBe(true);
    expect(audio.hidden).toBe(true);
    expect(tabs[4].tabIndex).toBe(0);
    tabs[4].dispatchEvent(left);
    expect(panels).toEqual([false, false, false]);
    expect(audio.hidden).toBe(false);
    expect(tabs[3].tabIndex).toBe(0);
    const previous = new Event("keydown"); Object.defineProperty(previous, "key", { value: "ArrowLeft" });
    tabs[3].dispatchEvent(previous);
    expect(panels).toEqual([false, true, false]);
    expect(audio.hidden).toBe(true);
    expect(tabs[2].tabIndex).toBe(0);
    const end = new Event("keydown"); Object.defineProperty(end, "key", { value: "End" });
    tabs[1].dispatchEvent(end);
    expect(tabs[4].attributes.get("aria-selected")).toBe("true");
    expect(audio.hidden).toBe(true);
    dialog.dispatchEvent(new Event("close"));
    expect(general.hidden).toBe(true);
    expect(audio.hidden).toBe(true);
    expect(panels).toEqual([false, false, false]);
    restore();
    expect(panels).toEqual([false, false, true]);
  } finally {
    if (original) Object.assign(globalThis, { document: original });
    else Reflect.deleteProperty(globalThis, "document");
  }
});
