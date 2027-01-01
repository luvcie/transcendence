import type { MarathonHudState } from "@42tris/core";
import { landscapeAt, latticeNodes, latticeOffset, route, symbolCenter, type Landscape } from "./marathon-route";
import "./marathon-scene.css";

// Tile fractions per meter, from the distant sky to the foreground.
const groundRates = [0.00032, 0.00115, 0.0033];
const distantRates = [0.00018, 0.00042, 0.00075];
const encounterRates = [0.00012, 0.00018, 0.00023, 0.00023];
const smooth = (x: number) => x * x * (3 - 2 * x);

async function decode(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

function beyondLights(torus: HTMLElement, lattice: HTMLElement) {
  const halo = document.createElement("div");
  halo.className = "lattice-lights";
  lattice.append(halo);
  function light(parent: HTMLElement, dx: number, dy: number, size: number) {
    const lamp = document.createElement("i");
    lamp.style.left = (symbolCenter.x + dx) / 2280 * 100 + "%";
    lamp.style.top = (symbolCenter.y + dy) / 720 * 100 + "%";
    lamp.style.width = size / 2280 * 100 + "%";
    parent.append(lamp);
    return lamp;
  }
  const core = light(torus, 0, 0, 214);
  const beads = latticeNodes().map((node, i) => {
    const [x, y] = latticeOffset(node);
    return light(halo, x, y, i === 0 ? 66 : 48);
  });
  let lit = 0;
  let time = 0;
  let animate = false;
  return {
    overlays: [core, halo],
    signal(dt: number, b2b: number, moving: boolean) {
      if (animate !== moving) {
        animate = moving;
        halo.toggleAttribute("data-motion", moving);
        core.toggleAttribute("data-motion", moving);
        if (!moving) halo.style.opacity = "1";
      }
      const count = Math.min(beads.length, Math.max(0, b2b));
      if (count !== lit) {
        for (let i = Math.min(count, lit); i < Math.max(count, lit); i++) {
          beads[i].toggleAttribute("data-lit", i < count);
        }
        lit = count;
        const level = (lit / beads.length) ** .85;
        core.style.opacity = String(level);
        core.style.transform = `translate(-50%, -50%) scale(${.56 + .5 * level})`;
      }
      // Pulse the whole constellation together, without updating 37 lights per frame.
      if (moving && lit) {
        time += dt;
        halo.style.opacity = String(.94 - .06 * Math.cos(time * Math.PI / 9000));
      }
    },
  };
}

function panorama(place: Landscape, origin: number) {
  const group = document.createElement("div");
  group.className = "panorama";
  group.dataset.place = place.name;
  // Keep the observatory, satellite and planets in view during the longer stretches.
  const rates = place.lights ? encounterRates : place.distant ? distantRates : groundRates;
  const sources = place.layers.map(name => `/marathon/${name}.webp`);
  const layers = place.layers.map((name, i) => {
    const layer = document.createElement("div");
    layer.className = name;
    layer.style.backgroundImage = `url("${sources[i]}")`;
    group.append(layer);
    return layer;
  });
  const torus = layers.find(layer => layer.className === "torus");
  const lattice = layers.find(layer => layer.className === "lattice");
  const finale = torus && lattice ? beyondLights(torus, lattice) : undefined;
  const lights = place.lights && !finale ? Array.from({ length: 8 }, (_, i) => {
    const light = document.createElement("i");
    light.className = "signal-light";
    light.hidden = true;
    light.style.left = (i % 2 ? 91 - i * 2 : 9 + i * 2) + "%";
    light.style.top = [39, 61, 31, 69, 58, 24, 67, 32][i] + "%";
    group.append(light);
    return light;
  }) : [];
  let phase = 0;
  let strength = 0;
  let pending = sources.length;
  let disposed = false;
  const retries: number[] = [];
  let timer: number | undefined;
  let worker: Worker | undefined;
  let urls: string[] = [];

  async function loadLayer(source: string, index: number, delay = 1000) {
    try {
      await decode(source);
    } catch {
      if (disposed) return;
      if (!urls.length) layers[index].style.backgroundImage = "";
      retries[index] = window.setTimeout(() => loadLayer(source, index, Math.min(delay * 2, 30000)), delay);
      return;
    }
    if (disposed) return;
    if (!layers[index].style.backgroundImage) layers[index].style.backgroundImage = `url("${source}")`;
    pending--;
  }
  sources.forEach((source, i) => void loadLayer(source, i));

  function clearBlur() {
    clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
    if (urls.length) layers.forEach((layer, i) => { layer.style.backgroundImage = `url("${sources[i]}")`; });
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
  }

  function updateBlur(blur: number, height: number) {
    clearBlur();
    for (const light of finale?.overlays ?? lights) light.style.filter = blur ? `blur(${blur}px)` : "none";
    group.style.removeProperty("--scene-filter");
    if (!blur || !height) return;
    group.style.setProperty("--scene-filter", `blur(${blur}px)`);
    if (typeof OffscreenCanvas === "undefined" || typeof Worker === "undefined") return;
    timer = window.setTimeout(() => {
      let job: Worker;
      try {
        job = new Worker(new URL("./marathon-blur-worker.ts", import.meta.url), { type: "module" });
      } catch { return; }
      worker = job;
      job.onerror = () => job.terminate();
      job.onmessage = async ({ data }: MessageEvent<Blob[] | null>) => {
        job.terminate();
        if (worker !== job || !data) return;
        const next = data.map(blob => URL.createObjectURL(blob));
        const decoded = await Promise.all(next.map(decode)).catch(() => null);
        if (!decoded || worker !== job) {
          next.forEach(url => URL.revokeObjectURL(url));
          return;
        }
        urls = next;
        layers.forEach((layer, i) => { layer.style.backgroundImage = `url("${urls[i]}")`; });
        group.style.removeProperty("--scene-filter");
      };
      job.postMessage({ urls: sources, radius: blur * 720 / height });
    }, 140);
  }

  return {
    group, place, updateBlur,
    get ready() { return pending === 0; },
    paint(position: number) {
      for (let i = place.fixedLayers ?? 0; i < layers.length; i++) {
        const name = place.layers[i];
        if (layers[i] === torus || layers[i] === lattice) continue;
        const travel = (position - origin) * rates[i];
        // The last stop is endless. Keep its foreground in view as the sky scrolls.
        const shift = name === "drift" ? .028 * (1 - Math.cos(travel * 20)) : travel % 1;
        layers[i].style.transform = `translate3d(calc(var(--tile) * ${-shift}), 0, 0)`;
      }
    },
    signal(dt: number, b2b: number, moving: boolean) {
      if (finale) return finale.signal(dt, b2b, moving);
      if (!lights.length) return;
      const target = Math.min(8, b2b);
      if (!target && !strength) return;
      if (moving) phase += dt / 1800;
      strength += Math.max(-dt / 750, Math.min(dt / 500, target - strength));
      for (let i = 0; i < lights.length; i++) {
        const light = lights[i];
        const level = Math.max(0, Math.min(1, strength - i));
        if (!level) {
          if (!light.hidden) light.hidden = true;
          continue;
        }
        if (light.hidden) light.hidden = false;
        const angle = moving ? phase + (i % 4) * 1.57 * (1 - smooth(strength / 8)) : 0;
        light.style.opacity = String(level * (.77 + .21 * Math.sin(angle)));
        light.style.transform = `translate3d(${6 * Math.cos(angle)}px, ${9 * Math.sin(angle)}px, 0)`;
      }
    },
    dispose() {
      disposed = true;
      retries.forEach(id => clearTimeout(id));
      group.remove();
      clearBlur();
    },
  };
}

export function mountMarathonScene() {
  const scene = document.querySelector<HTMLElement>("#marathon-scene")!;
  const mist = scene.querySelector<HTMLElement>(".sea-mist")!;
  const weather = scene.querySelector<HTMLElement>(".ice-weather")!;
  const snow = scene.querySelector<HTMLElement>(".snow")!;
  let snowfall = 0;
  let active = false;
  let journey = true;
  let practice = false;
  let motion = true;
  let blur = 0;
  let height = 0;
  let current: ReturnType<typeof panorama> | undefined;
  let next: ReturnType<typeof panorama> | undefined;
  let destination: Landscape = route[0];
  let fade = 0;
  let chill = 0;
  let position = 0;
  let lead = 0;
  let skipped = 0;

  function updateBlur() {
    current?.updateBlur(blur, height);
    next?.updateBlur(blur, height);
  }
  const resize = new ResizeObserver(([entry]) => {
    if (height === entry.contentRect.height) return;
    height = entry.contentRect.height;
    updateBlur();
  });
  resize.observe(scene);

  function prepare(place: Landscape) {
    const view = panorama(place, position);
    view.updateBlur(blur, height);
    return view;
  }

  function resetView() {
    current?.dispose();
    next?.dispose();
    current = next = undefined;
    scene.hidden = !active || (!journey && !practice);
    mist.style.opacity = "0";
    weather.hidden = true;
    fade = chill = snowfall = 0;
    if (scene.hidden) return;
    current = prepare(destination);
    current.paint(position);
    scene.insertBefore(current.group, mist);
  }

  return {
    configure(settings: { journey: boolean; motion: boolean; shading: boolean; blur: number }) {
      scene.toggleAttribute("data-no-shading", !settings.shading);
      scene.toggleAttribute("data-blurred", settings.blur > 0);
      motion = settings.motion;
      const changed = blur !== settings.blur;
      blur = settings.blur;
      if (journey !== settings.journey) {
        journey = settings.journey;
        resetView();
      } else if (changed) updateBlur();
    },
    reset(playing: boolean, start?: number) {
      active = playing;
      practice = start !== undefined;
      position = lead = start ?? 0;
      skipped = 0;
      destination = landscapeAt(position);
      resetView();
    },
    dispose() {
      resize.disconnect();
      current?.dispose();
      next?.dispose();
    },
    advance(hud: Pick<MarathonHudState, "meters" | "iceHp" | "frostCountdownSec">, deltaMs: number, reducedMotion: boolean, b2b = 0, meters = hud.meters) {
      destination = landscapeAt(meters);
      const moving = motion && !reducedMotion;
      const dt = Math.min(deltaMs, 50);
      if (!current || !moving) {
        skipped = meters - position;
        lead = position;
      }
      if (!current || dt <= 0) return;
      const target = meters - skipped;
      if (moving && position !== target) {
        // Two low-pass stages keep consecutive clears smooth and bound the camera speed.
        const step = -Math.expm1(-dt / 460);
        lead += Math.min(3.2, target - lead) * step;
        position += (lead - position) * step;
        if (target - position < 0.002) position = lead = target;
        current.paint(position);
        if (fade > 0) next?.paint(position);
      }

      // Preload just one stop. Ice changes the weather independently of distance.
      const ahead = destination !== current.place ? destination : landscapeAt(meters + 16);
      if (fade === 0 && next?.place !== ahead && (next || ahead !== current.place)) {
        next?.dispose();
        next = ahead === current.place ? undefined : prepare(ahead);
      }
      const previousFade = fade;
      if (next?.ready && (fade > 0 || next.place === destination)) {
        if (fade === 0) {
          next.paint(position);
          scene.insertBefore(next.group, mist);
        }
        fade = Math.min(1, fade + dt / 6000);
        next.group.style.opacity = String(smooth(fade));
        if (fade === 1) {
          current.dispose();
          current = next;
          next = undefined;
          fade = 0;
        }
      }
      if (previousFade !== fade) mist.style.opacity = String(moving ? .76 * fade * (1 - fade) : 0);
      current.signal(dt, b2b, moving);
      if (fade > 0) next?.signal(dt, b2b, moving);

      const warning = hud.frostCountdownSec === null ? 0 : .3 * (1 - hud.frostCountdownSec / 10);
      const cold = hud.iceHp.length ? Math.min(1, .32 + .17 * hud.iceHp.length + warning) : warning;
      if (chill !== cold) {
        chill += Math.max(-dt / 5500, Math.min(dt / 4000, cold - chill));
        weather.hidden = chill === 0;
        weather.style.opacity = String(chill);
      }
      if (chill > 0) {
        if (snow.hidden === moving) snow.hidden = !moving;
        if (moving) {
          snowfall = (snowfall + dt * (.014 + chill * .016)) % 1600;
          snow.style.transform = `translate3d(${-snowfall / 4}px, ${snowfall % 400}px, 0)`;
        }
      }
    },
  };
}
