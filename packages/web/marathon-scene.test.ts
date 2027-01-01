import { expect, test } from "bun:test";
import { createMarathonPps } from "./src/marathon-pps";
import { MARATHON_CONTACT_B2B } from "@42tris/core";
import { landscapeAt, route } from "./src/marathon-route";
import { mountMarathonScene } from "./src/marathon-scene";
import { FakeDocument } from "./test-dom";

test("PPS uses a five second window, excludes paused time and starts fresh on retry", () => {
  const meter = createMarathonPps();
  expect(meter.read(0, 0)).toBe("0.00");
  expect(meter.read(1, 0)).toBe("1.00");
  expect(meter.read(4, 2000)).toBe("2.00");
  expect(meter.read(4, 2000)).toBe("2.00");
  expect(meter.read(4, 5000)).toBe("0.60");
  expect(meter.read(4, 7000)).toBe("0.00");
  meter.read(5, 8000);
  meter.reset();
  expect(meter.read(0, 0)).toBe("0.00");
});

test("the ascent leads to the Moon, the outer Solar System, Contact and a permanent final landscape", () => {
  expect(route.slice(8).map(({ start, name }) => [start, name])).toEqual([
    [840, "Crystal Summit"], [910, "Observatory"], [980, "Thin Air"], [1050, "Above the Clouds"],
    [1120, "Sunlit Delta"], [1190, "Edge of Space"], [1260, "Stratosphere"], [1350, "The Moon"],
    [1470, "Mars"], [1570, "Jupiter"], [1680, "Saturn"], [1790, "Uranus"], [1890, "Neptune"],
    [1990, "Interstellar Void"], [2150, "The Signal"], [2310, "Contact"], [2500, "Beyond"],
  ]);
  for (const [i, place] of route.entries()) {
    if (i) expect(landscapeAt(place.start - 1)).toBe(route[i - 1]);
    expect(landscapeAt(place.start)).toBe(place);
  }
  expect(landscapeAt(10000)).toBe(landscapeAt(2500));
});

test("ice changes the weather through a six-second transition, thawing in place", async () => {
  const doc = new FakeDocument();
  const scene = doc.querySelector("#marathon-scene");
  Object.assign(scene.querySelector(".sea-mist"), { style: {} });
  const weather = Object.assign(scene.querySelector(".ice-weather"), { style: { opacity: "" } });
  const snow = Object.assign(scene.querySelector(".snow"), { style: { transform: "" } });
  const create = doc.createElement.bind(doc);
  doc.createElement = () => Object.assign(create(), { style: { removeProperty() {} } });
  Object.assign(scene, { insertBefore: (group: typeof scene) => scene.append(group) });
  const original = { document: globalThis.document, Image: globalThis.Image, ResizeObserver: globalThis.ResizeObserver };
  Object.assign(globalThis, {
    document: doc, Image: class { async decode() {} }, ResizeObserver: class { observe() {} disconnect() {} },
  });
  try {
    const view = mountMarathonScene();
    const places = () => scene.children.map(group => group.dataset.place);
    async function play(meters: number, iceRows: number, frames = 130, countdown: number | null = null, reduced = false, b2b = 0) {
      const state = { meters, iceHp: Array(iceRows).fill(6), frostCountdownSec: countdown };
      view.advance(state, 50, reduced, b2b);
      await Bun.sleep(0); // Resolve the offscreen decodes.
      for (let i = 1; i < frames; i++) view.advance(state, 50, reduced, b2b);
      expect(scene.children.length).toBeLessThanOrEqual(2);
    }
    view.reset(true);
    await play(270, 0, 130, 1);
    expect(places()).toEqual(["Sunset Coast"]);
    expect(weather.hidden).toBe(false);
    const warning = Number(weather.style.opacity);
    await play(280, 1, 60);
    expect(places()).toEqual(["Sunset Coast", "Twilight Bay"]);
    expect(Number(weather.style.opacity)).toBeGreaterThan(warning);
    const first = Number(weather.style.opacity);
    const flakes = snow.style.transform;
    await play(350, 4, 59);
    expect(places()).toHaveLength(2);
    expect(Number(weather.style.opacity)).toBeGreaterThan(first);
    expect(snow.style.transform).not.toBe(flakes);
    await play(350, 4, 4);
    expect(places()).toEqual(["Twilight Bay"]);
    await play(600, 0);
    expect(weather.hidden).toBe(true);
    expect(places()).toEqual(["Arctic Drift"]);
    await play(897, 4, 130, null, true);
    expect(snow.hidden).toBe(true);
    expect(places()).toEqual(["Crystal Summit"]);
    await play(1350, 4);
    expect(places()).toEqual(["The Moon"]);
    const lights = () => scene.children[0].children.filter(c => c.className === "signal-light" && !c.hidden);
    await play(1990, 0, 130, null, false, 5);
    expect(lights()).toHaveLength(0);
    await play(2150, 0, 130, null, false, 3);
    expect(lights()).toHaveLength(3);
    await play(2310, 0, 130, null, false, 12);
    expect(lights()).toHaveLength(8);
    const transforms = () => lights().map(light => (light as unknown as HTMLElement).style.transform);
    expect(new Set(transforms()).size).toBe(1);
    await play(2500, 0, 130, null, true, 4);
    expect(places()).toEqual(["Beyond"]);
    expect(lights()).toHaveLength(0);
    const layers = scene.children[0].children;
    const torus = layers.find(layer => layer.className === "torus")!;
    expect(torus.children).toHaveLength(1);
    const core = torus.children[0] as unknown as HTMLElement;
    const halo = layers.find(layer => layer.className === "lattice")!.children[0];
    const beads = halo.children;
    expect(beads).toHaveLength(MARATHON_CONTACT_B2B);
    const lit = () => beads.filter(b => b.attributes.has("data-lit"));
    expect(lit()).toHaveLength(4);
    expect(halo.attributes.has("data-motion")).toBe(false);
    const offsets = beads.map(bead => {
      const { left, top } = (bead as unknown as HTMLElement).style;
      return [Math.round((parseFloat(left) * 22.8 - 1596) / 46), Math.round((parseFloat(top) * 7.2 - 288) / 25.55)];
    });
    expect(new Set(offsets.map(String)).size).toBe(37);
    expect(offsets.slice(0, 7)).toEqual([[0, 0], [0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]]);
    expect(offsets[7]).toEqual([0, -4]);
    expect(offsets[19]).toEqual([0, -6]);
    for (let count = 0; count <= 38; count++) {
      await play(2550, 0, 1, null, false, count);
      expect(lit()).toEqual(beads.slice(0, count));
      expect(Number(core.style.opacity)).toBeCloseTo((Math.min(37, count) / 37) ** .85);
    }
    expect(halo.attributes.has("data-motion")).toBe(true);
    await play(2551, 0);
    expect(lit()).toHaveLength(0);
    expect(core.style.opacity).toBe("0");
    view.reset(true);
    expect(places()).toEqual(["Lantern Village"]);
    expect(weather.hidden).toBe(true);
    view.dispose();
    expect(places()).toEqual([]);
  } finally {
    Object.assign(globalThis, original);
  }
});
