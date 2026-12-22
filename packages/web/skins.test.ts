import { describe, expect, spyOn, test } from "bun:test";
import { MINOS, Piece, type PieceId } from "@42tris/core";
import { BUILTIN_SKINS, CLASSIC, customSkin, TETRIO_SKIN_DATABASE } from "./src/skin-catalog";
import { createSkinLoader, sheetTile, SKIN_CACHE_LIMIT, type LoadedSkin } from "./src/skin-loader";
import { parseCustomSkinUrl, parseSkinPreferences, removeCustom } from "./src/skin-preferences";
import { SkinState } from "./src/skin-state";
import { COLORS, drawIceTile, drawTile, pieceConnections, previewLayout } from "./src/tile-renderer";
import { fakeFileCache } from "./test-file-cache";

const a = "https://example.com/a.png", b = "https://example.com/b.png";
const four = BUILTIN_SKINS.find(def => def.id === "four")!;
const tetrio = BUILTIN_SKINS.find(def => def.id === "tetrio")!;
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function storage() {
  let value: string | null = null;
  return { getItem: () => value, setItem: (_key: string, next: string) => { value = next; } };
}
function fakeImage() {
  return { src: "", naturalWidth: 288, naturalHeight: 64, onload: null, onerror: null } as unknown as HTMLImageElement;
}
function loaded(def = tetrio): LoadedSkin { return { def, image: fakeImage(), tile: 30 }; }

describe("skin preferences", () => {
  test("accepts HTTPS only, trims and rejects credentials, malformed and oversized links", () => {
    expect(parseCustomSkinUrl(` ${a} `)).toBe(a);
    for (const url of ["http://example.com/x", "data:image/png;base64,x", "javascript:alert(1)",
      "https://u:p@example.com/x", "https://", "https://example.com/" + "x".repeat(512),
      "https://example.com/" + "é".repeat(100), null]) {
      expect(parseCustomSkinUrl(url)).toBeUndefined();
    }
  });
  test("validates persisted data and resolves unknown or missing selections", () => {
    const defaults = { active: "classic", customs: [] };
    for (const raw of [null, "{", "null", "[]", JSON.stringify({ active: "classic", customs: [a, a] }),
      JSON.stringify({ active: "classic", customs: ["http://example.com"] }),
      JSON.stringify({ active: "classic", customs: Array.from({ length: 13 }, (_, i) => a + i) })]) {
      expect(parseSkinPreferences(raw)).toEqual(defaults);
    }
    expect(parseSkinPreferences(JSON.stringify({ active: "custom:1", customs: [a] }))).toEqual({ active: "classic", customs: [a] });
    expect(parseSkinPreferences(JSON.stringify({ active: "unknown", customs: [] }))).toEqual(defaults);
    expect(parseSkinPreferences(JSON.stringify({ active: "four", customs: [a] }))).toEqual({ active: "four", customs: [a] });
  });
  test("removal preserves the selected URL when indexes shift", () => {
    expect(removeCustom({ active: "custom:1", customs: [a, b] }, 0)).toEqual({ active: "custom:0", customs: [b] });
    expect(removeCustom({ active: "custom:1", customs: [a, b] }, 1)).toEqual({ active: "classic", customs: [a] });
    expect(removeCustom({ active: "four", customs: [a] }, 0)).toEqual({ active: "four", customs: [] });
  });
});

describe("sheet layout and rendering", () => {
  test("catalog keeps the 65 original image skins alongside TETR.IO+ exports", () => {
    expect(BUILTIN_SKINS.filter(def => !def.url?.startsWith(TETRIO_SKIN_DATABASE))).toHaveLength(66);
    expect(BUILTIN_SKINS.filter(def => def.url?.startsWith(TETRIO_SKIN_DATABASE)).length).toBeGreaterThanOrEqual(286);
    expect(new Set(BUILTIN_SKINS.map(def => def.id)).size).toBe(BUILTIN_SKINS.length);
    expect(tetrio.tile).toBe(30);
    expect(BUILTIN_SKINS.find(def => def.id === "ppt")!.tile).toBe(36);
    expect(four.join).toEqual({ open: 0, joined: 1 });
  });
  test("validates inferred and explicit sizes and required joined rows", () => {
    expect(sheetTile(288, 32, customSkin(a, 0))).toBe(32);
    expect(sheetTile(270, 30, tetrio)).toBe(30);
    expect(sheetTile(288, 64, four)).toBe(32);
    for (const [w, h, def] of [[287, 32, CLASSIC], [288, 31, CLASSIC], [288, 32, four],
      [288, 32, tetrio], [0, 0, CLASSIC], [9000, 1000, CLASSIC]] as const) {
      expect(() => sheetTile(w, h, def)).toThrow();
    }
  });
  test("centers each spawn piece and detects vertical neighbors", () => {
    for (let piece = 1; piece <= 7; piece++) {
      const minos = MINOS[piece as PieceId][0];
      const offset = previewLayout(piece as PieceId, 150, 90, 30);
      const xs = [0, 2, 4, 6].map(i => offset.x + minos[i] * 30);
      const ys = [1, 3, 5, 7].map(i => offset.y + minos[i] * 30);
      expect(Math.min(...xs)).toBe(150 - Math.max(...xs) - 30);
      expect(Math.min(...ys)).toBe(90 - Math.max(...ys) - 30);
    }
    expect(pieceConnections([0, 0, 0, 1, 1, 1, 2, 1], 2) & 8).toBe(8);
    expect(pieceConnections([0, 0, 0, 1, 1, 1, 2, 1], 4) & 8).toBe(0);
  });
  test("maps garbage to column 0, ghosts to column 1 and Z2 through T8, uses joined rows", () => {
    const sprites: unknown[][] = [], fills: unknown[][] = [];
    const ctx = { fillStyle: "", globalAlpha: 0.25, drawImage: (...args: unknown[]) => sprites.push(args),
      fillRect: (...args: unknown[]) => fills.push(args) } as unknown as CanvasRenderingContext2D;
    const skin = { ...loaded(four), tile: 32 };
    for (let id = 1; id <= 7; id++) {
      drawTile(ctx, id, 10, 20, 30, skin, 8);
      expect(sprites.at(-1)!.slice(1)).toEqual([(id + 1) * 32, 32, 32, 32, 10, 20, 30, 30]);
      drawTile(ctx, id, 10, 20, 30, skin, 8, true);
      expect(ctx.fillStyle).toBe(COLORS[id]);
    }
    drawTile(ctx, 8, 10, 20, 30, skin, 8);
    expect(sprites.at(-1)!.slice(1)).toEqual([0, 32, 32, 32, 10, 20, 30, 30]);
    drawTile(ctx, 8, 0, 0, 30);
    expect(ctx.fillStyle).toBe("#6b7280");
    drawTile(ctx, 3, 10, 20, 30, { ...skin, ghost: true }, 8, true);
    expect(sprites.pop()!.slice(1)).toEqual([32, 32, 32, 32, 10, 20, 30, 30]);
    expect(ctx.globalAlpha).toBe(0.25);
    expect(sprites).toHaveLength(8);
    expect(fills).toHaveLength(8);
    expect(COLORS[Piece.L]).toBe("#f97316");
    expect(COLORS[Piece.O]).toBe("#eab308");
  });

  test("drawIceTile layers frost glaze and cracks over Classic or loaded skin garbage", () => {
    const ops: string[] = [];
    const strokes: string[] = [];
    const ctx = {
      fillStyle: "",
      strokeStyle: "#000",
      lineWidth: 1,
      drawImage: () => ops.push("drawImage"),
      fillRect: () => ops.push(`fillRect:${ctx.fillStyle}`),
      strokeRect: () => ops.push("strokeRect"),
      beginPath: () => ops.push("beginPath"),
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => { ops.push("stroke"); strokes.push(String(ctx.strokeStyle)); },
    } as unknown as CanvasRenderingContext2D;

    // Intact ice row (hp === maxHp) on Classic: garbage fill + frost glaze + border, no cracks
    drawIceTile(ctx, 0, 0, 30, 2, 39, 4, 4);
    expect(ops[0]).toBe(`fillRect:${COLORS[8]}`);
    expect(ops).toContain("strokeRect");
    expect(strokes).toHaveLength(0);

    // Damaged ice row (hp < maxHp) with a loaded skin: draws skin garbage sprite + glaze + shadow/highlight cracks
    ops.length = 0;
    strokes.length = 0;
    const skin = { ...loaded(four), tile: 32 };
    drawIceTile(ctx, 30, 0, 30, 3, 39, 1, 4, skin, 0, true, true);
    expect(ops[0]).toBe("drawImage");
    expect(ops).toContain("fillRect:rgba(185, 245, 255, 0.65)");
    expect(strokes).toHaveLength(2);
    expect(ctx.strokeStyle).toBe("#000");
    expect(ctx.lineWidth).toBe(1);
  });
});

describe("image loader", () => {
  test("waits for image decoding and permits retry after a decode failure", async () => {
    const decoding = deferred<void>(), images: HTMLImageElement[] = [];
    const load = createSkinLoader(() => {
      const img = fakeImage();
      img.decode = () => images[0] === img ? decoding.promise : Promise.resolve();
      images.push(img);
      return img;
    });
    const first = load(four);
    let finished = false;
    void first.then(() => { finished = true; }, () => { finished = true; });
    images[0].onload!(new Event("load"));
    await Promise.resolve();
    expect(finished).toBe(false);
    decoding.reject(new Error("Image decoding failed"));
    await expect(first).rejects.toThrow("Image decoding failed");
    const retry = load(four);
    expect(images).toHaveLength(2);
    images[1].onload!(new Event("load"));
    expect(await retry).toMatchObject({ image: images[1], ghost: true });
  });
  test("invalid dimensions are evicted so a corrected same-URL image can retry", async () => {
    const images: HTMLImageElement[] = [];
    const load = createSkinLoader(() => {
      const img = fakeImage();
      if (!images.length) Object.defineProperty(img, "naturalWidth", { value: 287 });
      images.push(img);
      return img;
    });
    const first = load(four), shared = load(four);
    expect(images).toHaveLength(1);
    const failures = Promise.all([first.catch(error => error), shared.catch(error => error)]);
    images[0].onload!(new Event("load"));
    for (const error of await failures) {
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toContain("nine equal");
    }
    const retry = load(four);
    expect(images).toHaveLength(2);
    images[1].onload!(new Event("load"));
    expect((await retry)!.tile).toBe(32);
    expect((await load(four))!.image).toBe(images[1]);
  });
  test("bounds settled images without evicting inflight requests or clearing active references", async () => {
    const images: HTMLImageElement[] = [];
    const load = createSkinLoader(() => { const img = fakeImage(); images.push(img); return img; });
    const pending = load(four);
    const def = (i: number) => ({ ...four, url: `${a}?${i}` });
    let active: LoadedSkin | undefined;
    for (let i = 0; i <= SKIN_CACHE_LIMIT; i++) {
      const request = load(def(i));
      images.at(-1)!.onload!(new Event("load"));
      const result = await request;
      if (i === 0) active = result;
    }
    const count = images.length;
    const shared = load(four);
    expect(images).toHaveLength(count);
    images[0].onload!(new Event("load"));
    expect((await pending)!.image).toBe((await shared)!.image);
    expect(active!.image.src).toBe(`${a}?0`);
    expect(active!.image.naturalWidth).toBe(288);
    await load(def(SKIN_CACHE_LIMIT));
    expect(images).toHaveLength(count);
    const evicted = load(def(0));
    expect(images).toHaveLength(count + 1);
    images.at(-1)!.onload!(new Event("load"));
    expect((await evicted)!.image).not.toBe(active!.image);
  });
  test("deduplicates inflight loads and caches images while validating each definition", async () => {
    const images: HTMLImageElement[] = [];
    const load = createSkinLoader(() => { const img = fakeImage(); images.push(img); return img; });
    const first = load(four), second = load(four);
    expect(images).toHaveLength(1);
    images[0].onload!(new Event("load"));
    expect((await first)!.image).toBe((await second)!.image);
    await load(four);
    expect(images).toHaveLength(1);
    await expect(load({ ...four, tile: 30 })).rejects.toThrow("nine equal");
  });
  test("the decoded byte budget evicts large sheets before reaching the entry limit", async () => {
    const images: HTMLImageElement[] = [];
    const load = createSkinLoader(() => { const img = { ...fakeImage(), naturalWidth: 4608, naturalHeight: 512 }; images.push(img); return img; });
    const def = (i: number) => ({ ...CLASSIC, url: `${a}?${i}` });
    for (let i = 0; i < 8; i++) {
      const pending = load(def(i));
      images.at(-1)!.onload!(new Event("load"));
      await pending;
    }
    await load(def(7));
    expect(images).toHaveLength(8);
    const evicted = load(def(0));
    expect(images).toHaveLength(9);
    images.at(-1)!.onload!(new Event("load"));
    expect((await evicted)!.tile).toBe(512);
  });
  test("errors clear inflight cache for retry", async () => {
    const images: HTMLImageElement[] = [];
    const load = createSkinLoader(() => { const img = fakeImage(); images.push(img); return img; });
    const failed = load(four);
    images[0].onerror!(new Event("error"));
    await expect(failed).rejects.toThrow("could not load");
    expect(images[0].onload).toBeNull();
    const retry = load(four);
    expect(images).toHaveLength(2);
    images[1].onload!(new Event("load"));
    expect((await retry)!.tile).toBe(32);
  });
  test("timeouts detach handlers and permit retry", async () => {
    const images: HTMLImageElement[] = [];
    const load = createSkinLoader(() => { const img = fakeImage(); images.push(img); return img; }, 5);
    await expect(load(four)).rejects.toThrow("timed out");
    expect(images[0].onload).toBeNull();
    expect(images[0].src).toBe("");
    const retry = load(four);
    images[1].onload!(new Event("load"));
    await retry;
  });
});

describe("selection and persistence races", () => {
  test("loaded-skin subscribers see fallback and committed custom selections until disposed", async () => {
    const slow = deferred<LoadedSkin | undefined>();
    const state = new SkinState(storage, async def => {
      if (def.id === "tetrio") return slow.promise;
      if (def.id === "ppt") throw new Error("offline");
      if (def.url) return loaded(def);
    });
    await state.select("four", false);
    const selections: (string | undefined)[] = [];
    const unsubscribe = state.subscribeLoaded(() => selections.push(state.loaded?.def.id));

    const pending = state.select("tetrio", false);
    expect(selections).toEqual([undefined]);
    expect(await state.add(a)).toBe(true);
    slow.resolve(loaded());
    await pending;
    expect(selections).toEqual([undefined, "custom:0"]);
    expect(state.loaded?.def.url).toBe(a);

    await state.select("ppt", false);
    expect(state.loaded).toBeUndefined();
    expect(selections).toEqual([undefined, "custom:0", undefined]);
    unsubscribe();
    await state.select("custom:0", false);
    expect(state.loaded?.def.url).toBe(a);
    expect(selections).toHaveLength(3);
  });

  test("restores custom images from disk and removes only the deleted URL", async () => {
    const cache = fakeFileCache(), store = storage();
    const fetch = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("png", { headers: { "Content-Type": "image/png" } }));
    const state = (valid = true) => new SkinState(() => store, createSkinLoader(() => {
      const img = fakeImage();
      if (!valid) Object.defineProperty(img, "naturalWidth", { value: 287 });
      queueMicrotask(() => img.onload!(new Event("load")));
      return img;
    }));
    try {
      const first = state();
      expect(await first.add(a)).toBe(true);
      expect(await first.add(b)).toBe(true);
      expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
      const restored = state();
      await restored.select("custom:0", false);
      expect(restored.loaded?.tile).toBe(32);
      expect(fetch).toHaveBeenCalledTimes(2);
      await restored.remove(0);
      expect(cache.has(a)).toBe(false);
      expect(cache.has(b)).toBe(true);
      expect(await restored.add(a)).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(3);
      const invalid = state(false);
      await invalid.select("custom:1", false);
      expect(invalid.message).toContain("nine equal");
      expect(cache.has(a)).toBe(false);
      expect(cache.has(b)).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally { fetch.mockRestore(); cache.restore(); }
  });
  test("a stale tab's failed add preserves saved and still-pending skin downloads", async () => {
    const cache = fakeFileCache(), store = storage();
    const missing = "https://example.com/missing.png";
    const fetch = spyOn(globalThis, "fetch").mockImplementation(async url =>
      url === missing ? new Response(null, { status: 404 }) : new Response("png"));
    const loader = () => createSkinLoader(() => {
      const img = fakeImage();
      queueMicrotask(() => img.onload!(new Event("load")));
      return img;
    });
    const cached = deferred<void>(), finish = deferred<void>();
    const load = loader();
    const stale = new SkinState(() => store, loader());
    const first = new SkinState(() => store, async def => {
      const skin = await load(def);
      if (def.url === b) {
        cached.resolve();
        await finish.promise;
      }
      return skin;
    });
    try {
      expect(await first.add(a)).toBe(true);
      expect(await stale.add(missing)).toBe(false);
      expect(cache.has(a)).toBe(true);

      const adding = first.add(b);
      await cached.promise;
      expect(await stale.add(missing)).toBe(false);
      expect(cache.has(a)).toBe(true);
      expect(cache.has(b)).toBe(true);
      finish.resolve();
      expect(await adding).toBe(true);

      const restored = new SkinState(() => store, loader());
      await restored.select("custom:1", false);
      expect(restored.loaded?.def.url).toBe(b);
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally { finish.resolve(); fetch.mockRestore(); cache.restore(); }
  });
  test("stale tabs merge additions and remove by URL after indexes shift", async () => {
    const saved = storage();
    const state = () => new SkinState(() => saved, async def => loaded(def));
    const first = state(), second = state(), third = "https://other.test/third.png";
    expect(await first.add(a)).toBe(true);
    expect(await second.add(b)).toBe(true);
    expect(state().preferences).toEqual({ active: "custom:1", customs: [a, b] });
    await first.remove(0);
    expect(await first.add(third)).toBe(true);
    await second.select("custom:1");
    expect(state().preferences).toEqual({ active: "custom:0", customs: [b, third] });
    await second.remove(1);
    expect(state().preferences).toEqual({ active: "classic", customs: [third] });
  });
  test("late success and failure cannot overwrite a newer selection", async () => {
    const old = deferred<LoadedSkin | undefined>();
    const store = storage();
    const state = new SkinState(() => store, def => def.id === "tetrio" ? old.promise : Promise.resolve(undefined));
    const pending = state.select("tetrio");
    await state.select("classic");
    old.resolve(loaded()); await pending;
    expect(state.loaded).toBeUndefined();
    expect(parseSkinPreferences(store.getItem()).active).toBe("classic");
    const failure = deferred<LoadedSkin | undefined>();
    const other = new SkinState(() => store, def => def.id === "tetrio" ? failure.promise : Promise.resolve(undefined));
    const failing = other.select("tetrio"); await other.select("classic");
    failure.reject(new Error("old failure")); await failing;
    expect(other.message).not.toContain("old failure");
  });
  test("storage exceptions preserve session selection and custom additions", async () => {
    const state = new SkinState(() => { throw new Error("blocked"); }, async def => def.url ? loaded(def) : undefined);
    expect(await state.add(a)).toBe(true);
    expect(state.preferences).toEqual({ active: "custom:0", customs: [a] });
    expect(state.loaded!.def.url).toBe(a);
    expect(state.message).toContain("session");
    await state.select("four");
    expect(state.loaded!.def.id).toBe("four");
    expect(state.preferences.customs).toEqual([a]);
  });
  test("custom validation cannot replace a later choice or resurrect removed links", async () => {
    const pending = deferred<LoadedSkin | undefined>();
    const state = new SkinState(storage, def => def.url === a ? pending.promise : Promise.resolve(undefined));
    const add = state.add(a); await state.select("classic");
    pending.resolve(loaded(customSkin(a, 0)));
    expect(await add).toBe(false);
    expect(state.preferences.customs).toEqual([]);
  });
  test("removing a selected custom invalidates its outstanding load", async () => {
    const pending = deferred<LoadedSkin | undefined>();
    const store = storage();
    store.setItem("", JSON.stringify({ active: "custom:0", customs: [a] }));
    const state = new SkinState(() => store, def => def.url ? pending.promise : Promise.resolve(undefined));
    const selection = state.select("custom:0");
    await state.remove(0);
    pending.resolve(loaded(customSkin(a, 0))); await selection;
    expect(state.loaded).toBeUndefined();
    expect(parseSkinPreferences(store.getItem())).toEqual({ active: "classic", customs: [] });
  });
  test("failed custom addition preserves the previous skin", async () => {
    const state = new SkinState(storage, async def => {
      if (def.url === a) throw new Error("invalid dimensions");
      return loaded(def);
    });
    await state.select("four");
    expect(await state.add(a)).toBe(false);
    expect(state.preferences.active).toBe("four");
    expect(state.loaded!.def.id).toBe("four");
    expect(state.preferences.customs).toEqual([]);
  });
  test("closing the tab cancels additions without canceling a selected image load", async () => {
    const pending = deferred<LoadedSkin | undefined>();
    const state = new SkinState(storage, () => pending.promise);
    const selection = state.select("tetrio"); state.cancelPendingAdd();
    pending.resolve(loaded()); await selection;
    expect(state.loaded!.def.id).toBe("tetrio");
    const added = state.add(a); state.cancelPendingAdd();
    expect(await added).toBe(false);
  });
  test("failed selection falls back and retry succeeds", async () => {
    let fails = true;
    const state = new SkinState(storage, async def => { if (fails) throw new Error("offline"); return loaded(def); });
    await state.select("four");
    expect(state.loaded).toBeUndefined(); expect(state.message).toContain("Classic");
    fails = false; await state.select("four");
    expect(state.loaded!.def.id).toBe("four");
  });
  test("custom additions reject duplicates and enforce the 12-link cap", async () => {
    const saved = storage();
    const state = new SkinState(() => saved, async def => loaded(def));
    expect(await state.add(a)).toBe(true);
    expect(await state.add(a)).toBe(false);
    for (let i = 1; i < 12; i++) expect(await state.add(a + i)).toBe(true);
    expect(await state.add(b)).toBe(false);
    expect(state.preferences.customs).toHaveLength(12);
  });
});
