import { MARATHON_BEYOND_METERS, MARATHON_CONTACT_B2B } from "@42tris/core";
import { landscapeAt, route } from "./marathon-route";

// Keep the practice position and simulated lights out of the game and its results.
export function mountMarathonPractice(jump: (meters: number) => void, focusGame: () => void) {
  const panel = document.querySelector<HTMLElement>("#marathon-practice")!;
  const place = panel.querySelector("select")!;
  const distance = panel.querySelector<HTMLInputElement>("input[type=number]")!;
  const lights = panel.querySelector<HTMLInputElement>("input[type=range]")!;
  const count = panel.querySelector("output")!;
  const live = panel.querySelector("button")!;
  const maxLights = MARATHON_CONTACT_B2B;
  const params = new URLSearchParams(location.search);
  const last = route.at(-1)!.start;
  const start = Number(params.get("m") || last);
  let checkpoint = Number.isSafeInteger(start) && start >= 0 && start <= Number(distance.max)
    ? start : last;
  let offset = checkpoint;
  let earned = 0;
  let shown = -1;
  let override: number | undefined;
  let previewMeters: number | null = null;
  for (const stop of route) place.add(new Option(stop.name, String(stop.start)));
  panel.hidden = false;
  const previousTitle = document.title;
  document.title = "Marathon+ practice | 42tris";

  function showPosition(meters: number) {
    if (meters === shown) return;
    shown = meters;
    place.value = String(landscapeAt(meters).start);
    if (document.activeElement !== distance) distance.value = String(meters);
  }

  function seek(meters: number) {
    checkpoint = meters;
    previewMeters = null;
    offset = meters - earned;
    focusGame();
    shown = -1;
    showPosition(meters);
    jump(meters);
  }
  place.onchange = () => seek(Number(place.value));
  distance.onchange = () => {
    if (distance.value && distance.validity.valid) seek(distance.valueAsNumber);
    else distance.value = String(shown);
  };
  distance.onblur = () => { distance.value = String(shown); };
  distance.onkeydown = event => {
    if (event.key === "Enter") focusGame();
  };

  function showLights(value: number) {
    lights.valueAsNumber = value;
    count.value = "×" + value;
  }
  function setLights(value?: number) {
    override = value;
    if (value !== undefined) showLights(value);
    live.setAttribute("aria-pressed", String(value === undefined));
  }
  lights.max = String(maxLights);
  setLights(maxLights);
  lights.oninput = () => setLights(lights.valueAsNumber);
  lights.onpointerup = focusGame;
  lights.onkeydown = event => {
    if (event.key === "Enter") focusGame();
  };
  live.onclick = () => { setLights(); focusGame(); };
  showPosition(checkpoint);

  return {
    reset() {
      earned = 0;
      previewMeters = null;
      offset = checkpoint;
      showPosition(checkpoint);
      return checkpoint;
    },
    get position() { return shown; },
    get contactPreview() { return previewMeters; },
    get b2b() { return override; },
    observe(meters: number, chain: number) {
      earned = meters;
      showPosition(offset + meters);
      const level = override ?? Math.min(maxLights, chain);
      if (override === undefined && lights.valueAsNumber !== level) showLights(level);
      if (shown >= MARATHON_BEYOND_METERS && level === maxLights) previewMeters ??= shown;
    },
    dispose() {
      panel.remove();
      document.title = previousTitle;
      history.replaceState(null, "", "/");
    },
  };
}
