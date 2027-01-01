import { FIRST_FROST_METERS } from "@42tris/core";
import { render } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { EXAMPLE, importBackground, openBackgrounds, readBackgrounds, saveBackground, type Background, type BackgroundChange } from "./backgrounds";
import { Button } from "./ui/button";
import { CheckboxField } from "./ui/checkbox-field";
import { RangeField } from "./ui/range-field";
import { landscapeAt, route } from "./marathon-route";
import type { mountMarathonScene } from "./marathon-scene";
import "./backgrounds.css";

const blurKey = "42tris.backgroundBlur";
const journeyKey = "42tris.marathonArctic"; // Preserve the original background choice.
const motionKey = "42tris.marathonMotion";
const shadingKey = "42tris.marathonShading";
const discoveredKey = "42tris.marathonDiscovered";
const maxBlur = 12;

function read(key: string) {
  try { return localStorage.getItem(key); }
  catch { return null; }
}

function initialBlur() {
  const saved = read(blurKey);
  if (saved === null) return read("42tris.marathonBlur") === "true" ? 4 : 0;
  const px = Number(saved);
  return px >= 0 && px <= maxBlur && Number.isInteger(px * 4) ? px : 0;
}

function discoveryIndex(value: string | null) {
  const saved = Number(value);
  // Preserve the last unlocked landscape from before the ascent was extended.
  const milestone = saved === 960 || saved === 1080 ? 1050 : saved === 1200 ? 1260 : saved;
  const reached = landscapeAt(milestone);
  return route.findIndex(place => place === reached);
}

export function mountBackgroundSettings(panel: HTMLElement, backdrop: HTMLImageElement,
  scene: ReturnType<typeof mountMarathonScene>) {
  const [blur, setBlur] = createSignal(initialBlur(), { name: "backgroundBlur" });
  const [journey, setJourney] = createSignal(read(journeyKey) !== "false", { name: "marathonJourney" });
  let furthest = discoveryIndex(read(discoveredKey));
  const [discovered, setDiscovered] = createSignal(furthest, { name: "discoveredStops" });
  const [stop, setStop] = createSignal(0, { name: "journeyPreview" });
  const [motion, setMotion] = createSignal(read(motionKey) !== "false", { name: "marathonMotion" });
  const [shading, setShading] = createSignal(read(shadingKey) !== "false", { name: "marathonShading" });
  const [images, setImages] = createSignal<Background[]>([], { name: "backgrounds" });
  const [active, setActive] = createSignal<Background | undefined>(undefined, { name: "activeBackground" });
  const [note, setNote] = createSignal("", { name: "backgroundStatus" });
  const [ready, setReady] = createSignal(false, { name: "backgroundsReady" });
  const [open, setOpen] = createSignal(false, { name: "backgroundsOpen" });
  const example = () => images().find(item => item.id === "example");
  let db: IDBDatabase | undefined;
  let pending: AbortController | undefined;
  let link!: HTMLInputElement, upload!: HTMLInputElement;

  function save(key: string, value: number | boolean) {
    try { localStorage.setItem(key, String(value)); }
    catch { setNote("Could not save this change. It applies for this session only."); }
  }

  function syncDiscovery(index: number) {
    const saved = discoveryIndex(read(discoveredKey));
    furthest = Math.max(furthest, index, saved);
    setDiscovered(furthest);
    if (furthest > saved) save(discoveredKey, route[furthest].start);
  }

  async function restore() {
    try {
      db = await openBackgrounds();
      const saved = await readBackgrounds(db);
      setImages(saved.images);
      setActive(saved.images.find(item => item.id === saved.active));
    } catch {
      setNote("Saved backgrounds are unavailable. Changes may only last for this session.");
    } finally { setReady(true); }
  }

  async function select(item?: Background, change?: BackgroundChange) {
    pending?.abort();
    pending = undefined;
    setActive(item);
    setNote("");
    const added = change?.add;
    if (added) setImages(list => [...list, added]);
    if (change?.remove) {
      setImages(list => list.filter(entry => entry.id !== change.remove));
      link.focus();
    }
    try {
      if (!db) throw new Error();
      await saveBackground(db, item?.id ?? "dark", change);
    } catch { setNote("Could not save this change. It applies for this session only."); }
  }

  async function add(source: File | string) {
    pending?.abort();
    const request = new AbortController();
    pending = request;
    setNote("Preparing image…");
    try {
      const saved = source === EXAMPLE ? example() : undefined;
      const image = saved ?? await importBackground(source, request.signal);
      if (request.signal.aborted) return;
      if (source === link.value.trim()) link.value = "";
      await select(image, saved ? undefined : { add: image });
    } catch (error) {
      if (!request.signal.aborted) {
        pending = undefined;
        setNote(error instanceof Error ? error.message : "Could not load this image.");
      }
    }
  }

  function Choice(props: { label: string; item?: Background; example?: boolean }) {
    const selected = () => props.example ? active()?.id === "example" : active() === props.item;
    return <Button class="background-choice" aria-pressed={selected() ? "true" : "false"} disabled={!ready()}
      onClick={() => props.example && !props.item ? add(EXAMPLE) : select(props.item)}>
      <span class="background-preview">
        <Show when={props.item || props.example}>
          <img alt="" src={props.item?.preview ?? EXAMPLE} crossorigin="anonymous" referrerpolicy="no-referrer" />
        </Show>
      </span>
      <span class="u-truncate" title={props.label}>{props.label}</span>
      <Show when={selected()}><span class="background-check" aria-hidden="true">✓</span></Show>
    </Button>;
  }

  const dispose = render(() => {
    onSettled(() => {
      void restore();
      function onStorage(event: StorageEvent) {
        if (event.key === discoveredKey && event.newValue !== null && event.storageArea === localStorage) {
          syncDiscovery(discoveryIndex(event.newValue));
        }
      }
      window.addEventListener("storage", onStorage);
      return () => {
        window.removeEventListener("storage", onStorage);
        pending?.abort();
        db?.close();
      };
    });
    createEffect(() => ({ blur: blur(), journey: journey(), motion: motion(), shading: shading() }), settings => {
      if (settings.blur) backdrop.style.setProperty("--blur", settings.blur + "px");
      else backdrop.style.removeProperty("--blur");
      scene.configure(settings);
    }, { name: "backgroundEffects" });
    createEffect(() => active()?.image, image => {
      if (!image) { backdrop.removeAttribute("src"); return; }
      const url = URL.createObjectURL(image);
      backdrop.src = url;
      return () => URL.revokeObjectURL(url);
    }, { name: "gameplayBackground" });
    return <>
      <RangeField id="background-blur" label="Gaussian blur" min={0} max={maxBlur} step={0.25}
        value={blur()} valueText={blur() ? blur() + " px" : "Off"}
        onChange={value => { setBlur(value); save(blurKey, value); }} />
      <p class="hint">The board stays sharp. With blur off, the background softens only while Settings is open.</p>
      <h2>Marathon+ background</h2>
      <Show when={open()}>
        <div class="marathon-choices" style={{ "--preview-blur": blur() / 4 + "px" }}>
          <Button class="background-choice" aria-pressed={journey() ? "true" : "false"}
            onClick={() => { setJourney(true); save(journeyKey, true); }}>
            <span class="background-preview"><span class="journey-preview" /></span>
            Journey
            <Show when={journey()}><span class="background-check" aria-hidden="true">✓</span></Show>
          </Button>
          <Button class="background-choice" aria-pressed={!journey() ? "true" : "false"}
            onClick={() => { setJourney(false); save(journeyKey, false); }}>
            <span class="background-preview">
              <Show when={active()}>{item => <img alt="" src={item().preview} />}</Show>
            </span>
            Same as gameplay
            <Show when={!journey()}><span class="background-check" aria-hidden="true">✓</span></Show>
          </Button>
        </div>
      </Show>
      <Show when={journey()}>
        <CheckboxField id="marathon-motion" preference="marathonMotion" checked={motion()}
          onChange={value => { setMotion(value); save(motionKey, value); }}>Move Marathon+ background</CheckboxField>
        <CheckboxField id="marathon-shading" preference="marathonShading" checked={shading()}
          onChange={value => { setShading(value); save(shadingKey, value); }}>Darken the area around the board</CheckboxField>
        <p class="hint">Travel farther to discover new landscapes. Frost can start at {FIRST_FROST_METERS} m. Ice brings snow and colder skies.
          Reduced motion stops scrolling. Coastal and mountain art by <a id="marathon-credit"
          href="https://bongseng.itch.io/wip-winter-night-parallax" target="_blank" rel="noopener noreferrer">Bongseng</a>.</p>
        <details class="hint">
          <summary>Preview the route</summary>
          <div class="journey-window" style={{ "--preview-blur": blur() / 2 + "px" }}>
            <div class="journey-preview" style={{ "background-position-y": (100 * stop() / (route.length - 1)) + "%" }} />
            <strong>{route[stop()].name}</strong>
          </div>
          <div class="journey-stops" role="group" aria-label="Preview location">
            <For each={route}>{(place, index) =>
              <Button aria-pressed={stop() === index() ? "true" : "false"} disabled={index() > discovered()}
                title={index() > discovered() ? "Reach " + place.start + " m to unlock" : place.name}
                onClick={() => setStop(index())}>{place.start} m</Button>}
            </For>
          </div>
          <p>{discovered() + 1} of {route.length} discovered in this browser</p>
        </details>
      </Show>
      <details class="hint">
        <summary>How distance works</summary>
        Travel 1 m without a clear, or 2, 3 or 4 m for a single, double or triple.
        Starting B2B earns 7 m and extending it earns 9 m. Combos add 1–5 m to each clear.
      </details>
      <h2>Gameplay background</h2>
      <p class="hint">Images are dimmed during play. Choose a file up to 20 MB or an HTTPS image link. Backgrounds are saved only in this browser.</p>
      <form class="u-grid u-gap-[8px]" onSubmit={event => {
        event.preventDefault();
        void add(link.value.trim());
      }} novalidate>
        <label for="background-link">Image URL</label>
        <div class="u-flex u-gap-[8px]">
          <input id="background-link" ref={el => { link = el; }} type="url" autocomplete="off" placeholder="https://…" maxlength={2048} spellcheck={false} />
          <Button type="submit" disabled={!ready()}>Add</Button>
        </div>
        <input ref={el => { upload = el; }} type="file" accept="image/*" aria-label="Background file" hidden onChange={() => {
          const file = upload.files?.[0];
          upload.value = "";
          if (file) void add(file);
        }} />
        <div class="u-card-actions">
          <Button disabled={!ready()} onClick={() => upload.click()}>Upload image</Button>
          <Button disabled={!ready()} onClick={() => select()}>Reset to dark</Button>
        </div>
      </form>
      <p class="hint" role="status">{note() || `Selected: ${active()?.label ?? "Dark (default)"}`}</p>
      <Show when={open() && ready()}>
        <div class="background-library">
          <Choice label="Dark (default)" />
          <Choice label="City lights" item={example()} example />
          <For each={images().filter(item => item.id !== "example")}>{item =>
            <div class="u-grid u-gap-[6px]">
              <Choice label={item.label} item={item} />
              <Button aria-label={`Remove ${item.label}`}
                onClick={() => select(active() === item ? undefined : active(), { remove: item.id })}>Remove</Button>
            </div>}
          </For>
        </div>
      </Show>
    </>;
  }, panel);
  return {
    discover(meters: number) {
      if (furthest + 1 >= route.length || meters < route[furthest + 1].start) return;
      const reached = landscapeAt(meters);
      syncDiscovery(route.findIndex(place => place === reached));
    },
    show(visible: boolean) {
      panel.hidden = !visible;
      setOpen(visible);
      if (!visible && pending) { pending.abort(); pending = undefined; setNote(""); }
    },
    dispose,
  };
}
