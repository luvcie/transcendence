import { render } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { EXAMPLE, importBackground, openBackgrounds, readBackgrounds, saveBackground, type Background, type BackgroundChange } from "./backgrounds";
import { Button } from "./ui/button";
import "./backgrounds.css";

export function mountBackgroundSettings(panel: HTMLElement, backdrop: HTMLImageElement) {
  const [images, setImages] = createSignal<Background[]>([], { name: "backgrounds" });
  const [active, setActive] = createSignal<Background | undefined>(undefined, { name: "activeBackground" });
  const [note, setNote] = createSignal("", { name: "backgroundStatus" });
  const [ready, setReady] = createSignal(false, { name: "backgroundsReady" });
  const [open, setOpen] = createSignal(false, { name: "backgroundsOpen" });
  const example = () => images().find(item => item.id === "example");
  let db: IDBDatabase | undefined;
  let pending: AbortController | undefined;
  let link!: HTMLInputElement, upload!: HTMLInputElement;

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
      return () => { pending?.abort(); db?.close(); };
    });
    createEffect(() => active()?.image, image => {
      if (!image) { backdrop.removeAttribute("src"); return; }
      const url = URL.createObjectURL(image);
      backdrop.src = url;
      return () => URL.revokeObjectURL(url);
    }, { name: "gameplayBackground" });
    return <>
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
    show(visible: boolean) {
      panel.hidden = !visible;
      setOpen(visible);
      if (!visible && pending) { pending.abort(); pending = undefined; setNote(""); }
    },
    dispose,
  };
}
