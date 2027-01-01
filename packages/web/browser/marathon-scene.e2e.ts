import { expect, test, type Page } from "@playwright/test";

const positions = (page: Page) => page.locator("#marathon-scene .panorama > div").evaluateAll(layers =>
  layers.map(layer => new DOMMatrix(getComputedStyle(layer).transform).m41));

async function nextFrames(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

test("Marathon+ loads only its active layers, glides on locks, and pauses with the game", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", req => {
    if (req.url().includes("/marathon/")) requests.push(new URL(req.url()).pathname);
  });
  await page.goto("/");
  const scene = page.locator("#marathon-scene");
  await expect(scene).toBeHidden();
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(scene).toBeVisible();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests.sort()).toEqual(["/marathon/quay.webp", "/marathon/valley.webp", "/marathon/village.webp"]);
  await expect(scene.locator(".panorama")).toHaveAttribute("data-place", "Lantern Village");
  await expect(scene).toHaveText("");
  await expect(page.locator("#marathon-pps")).toHaveText("0.00");
  await page.keyboard.press("ArrowRight");
  await nextFrames(page);
  expect(await positions(page)).toEqual([0, 0, 0]);
  await page.keyboard.press("Space");
  await expect(page.locator("#marathon-distance")).toHaveText("1 m");
  await expect(page.locator("#marathon-pps")).not.toHaveText("0.00");
  await expect.poll(async () => (await positions(page))[2]).toBeLessThan(-0.1);
  await page.locator("#nav-settings-button").click();
  const [sky, village, quay] = await positions(page);
  expect(sky).toBeLessThan(0);
  expect(village).toBeLessThan(sky);
  expect(quay).toBeLessThan(village);
  await page.getByRole("tab", { name: "Backgrounds" }).click();
  const blur = page.getByRole("slider", { name: "Gaussian blur" });
  await expect(blur).toHaveAttribute("aria-valuetext", "Off");
  await blur.press("ArrowRight");
  await expect(blur).toHaveAttribute("aria-valuetext", "0.25 px");
  await blur.press("End");
  await blur.press("ArrowLeft");
  await expect(blur).toHaveValue("11.75");
  for (const layer of ["valley", "village", "quay"]) {
    await expect(scene.locator("." + layer)).toHaveCSS("background-image", /blob:/, { timeout: 10000 });
    await expect(scene.locator("." + layer)).toHaveCSS("filter", "none");
  }
  await expect(page.locator("#board")).toHaveCSS("filter", "none");
  expect(await positions(page)).toEqual([sky, village, quay]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#game-view")).toBeFocused();
  await page.keyboard.press("r");
  await expect(page.locator("#marathon-distance")).toHaveText("0 m");
  expect(await positions(page)).toEqual([0, 0, 0]);
  await page.locator("#home-button").click();
  await expect(scene).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(scene.locator(".valley")).toHaveCSS("background-image", /blob:/, { timeout: 10000 });
  await page.locator("#nav-settings-button").click();
  await page.getByRole("tab", { name: "Backgrounds" }).click();
  await expect(blur).toHaveValue("11.75");
  await blur.press("Home");
  await expect(scene.locator(".valley")).toHaveCSS("background-image", /valley\.webp/);
  await expect(scene.locator(".valley")).toHaveCSS("filter", "none");
});

test("reduced motion and the motion setting keep the scene still without losing distance", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await page.keyboard.press("Space");
  await nextFrames(page);
  expect(await positions(page)).toEqual([0, 0, 0]);
  await page.locator("#nav-settings-button").click();
  await page.getByRole("tab", { name: "Backgrounds" }).click();
  await page.getByRole("checkbox", { name: "Move Marathon+ background" }).uncheck();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Space");
  await nextFrames(page);
  await expect(page.locator("#marathon-distance")).toHaveText("2 m");
  expect(await positions(page)).toEqual([0, 0, 0]);
});

test("the climb scrolls sideways without zooming or moving the sunrise", async ({ page }) => {
  await page.goto("/debug?m=840");
  const scene = page.locator("#marathon-scene .panorama");
  const landscape = page.getByRole("combobox", { name: "Landscape" });
  const view = () => scene.locator(":scope > div").evaluateAll(layers => layers.map(layer => {
    const matrix = new DOMMatrix(getComputedStyle(layer).transform);
    return { x: matrix.m41, y: matrix.m42, scaleX: matrix.a, scaleY: matrix.d };
  }));
  for (const [meters, fixed] of [[840, 0], [910, 1], [980, 1], [1050, 1], [1120, 2], [1190, 2], [1260, 2]]) {
    if (meters !== 840) await landscape.selectOption(String(meters));
    await page.keyboard.press("Space");
    await expect.poll(async () => (await view())[2].x).toBeLessThan(-0.1);
    const layers = await view();
    for (const [i, layer] of layers.entries()) {
      expect(layer).toMatchObject({ y: 0, scaleX: 1, scaleY: 1 });
      if (i < fixed) expect(layer.x).toBe(0);
      else expect(layer.x).toBeLessThan(0);
    }
    await page.keyboard.press("r");
    await expect(page.locator("#marathon-distance")).toHaveText("0 m");
  }
});

test("Marathon+ counts a single and a combo single in the distance HUD", async ({ page }) => {
  // Keep key taps shorter than auto-repeat even on a busy machine.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto("/");
  // Seed the opening bag (O I Z J T S) for two consecutive singles on drops 5 and 6.
  await page.evaluate(() => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
      if (array instanceof Uint32Array && array.length === 1) {
        Reflect.deleteProperty(crypto, "getRandomValues");
        array[0] = 26;
        return array;
      }
      return random(array);
    };
  });
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  for (const [offset, meters] of [[4, 1], [-3, 2], [0, 3], [2, 4], [-3, 6], [3, 9]]) {
    await page.clock.runFor(250);
    for (let i = 0; i < Math.abs(offset); i++) {
      await page.keyboard.press(offset < 0 ? "ArrowLeft" : "ArrowRight");
    }
    await page.keyboard.press("Space");
    await expect(page.locator("#marathon-distance")).toHaveText(meters + " m");
  }
  await expect(page.locator("#line-count")).toHaveText("2");
  await expect(page.locator("#combo-count")).toHaveText("1");
  await expect(page.locator("#marathon-pps")).toHaveText("4.80");
  await page.clock.fastForward(5200);
  await expect(page.locator("#marathon-pps")).toHaveText("0.00");
});

test("legacy blur and motion preferences work in the narrow Backgrounds panel", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => {
    localStorage.setItem("42tris.marathonBlur", "true");
    localStorage.setItem("42tris.marathonMotion", "false");
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Backgrounds" }).click();
  await expect(page.locator("#background-blur")).toHaveValue("4");
  await expect(page.locator("#marathon-motion")).not.toBeChecked();
  await page.getByText("Preview the route", { exact: true }).click();
  const stops = page.getByRole("group", { name: "Preview location" });
  await expect(stops.getByRole("button")).toHaveCount(25);
  await expect(stops.getByRole("button", { name: "0 m", exact: true })).toBeEnabled();
  await expect(stops.getByRole("button", { name: "90 m", exact: true })).toBeDisabled();
  await expect(stops.getByRole("button", { name: "1350 m", exact: true })).toBeDisabled();
  await expect(page.locator(".journey-window strong")).toHaveText("Lantern Village");
  await expect(stops.locator('[title="Beyond"]')).toHaveCount(0);
  const dialog = page.locator("#settings-dialog");
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.locator("#background-blur").press("Home");
  await page.reload();
  await expect(page.locator("#background-blur")).toHaveValue("0");
});

test("Marathon+ keeps the selected blur if worker canvas filters are unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("42tris.backgroundBlur", "3.75");
    Object.defineProperty(window, "OffscreenCanvas", { value: undefined });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(page.locator("#marathon-scene .valley")).toHaveCSS("filter", "blur(3.75px)");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await positions(page))[2]).toBeLessThan(-0.1);
  await expect(page.locator("#board")).toHaveCSS("filter", "none");
});

test("Settings restores the tab, softens only while open, and saves the board gradient", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  const view = page.locator("#marathon-scene .panorama");
  const tab = page.locator("#tab-backgrounds");
  const shading = page.getByRole("checkbox", { name: "Darken the area around the board" });
  const gradient = () => page.locator("#marathon-scene").evaluate(el => getComputedStyle(el, "::before").backgroundImage);
  await expect(view).toHaveCSS("filter", "none");
  await page.locator("#nav-settings-button").click();
  await expect(view).toHaveCSS("filter", "blur(4px)");
  await tab.click();
  await expect(shading).toBeChecked();
  expect(await gradient()).toContain("linear-gradient");
  await shading.uncheck();
  await expect.poll(gradient).toBe("none");
  await page.keyboard.press("Escape");
  await expect(view).toHaveCSS("filter", "none");
  await page.keyboard.press("Space");
  await expect(page.locator("#marathon-distance")).toHaveText("1 m");
  await page.locator("#nav-settings-button").click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(tab).toBeFocused();
  await expect(page.locator("#background-blur")).toHaveValue("0");
  await page.locator("#background-blur").press("ArrowRight");
  await expect(view).toHaveCSS("filter", "none");
  await page.reload();
  await page.locator("#nav-settings-button").click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(shading).not.toBeChecked();
  await expect(page.locator("#background-blur")).toHaveValue("0.25");
  await shading.check();
  await expect.poll(gradient).toContain("linear-gradient");
});

test("the route remembers discovered locations while keeping future places hidden", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("42tris.marathonDiscovered", "840"));
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.locator("#tab-backgrounds").click();
  await page.getByText("Preview the route", { exact: true }).click();
  const stops = page.getByRole("group", { name: "Preview location" });
  await stops.getByRole("button", { name: "840 m" }).click();
  await expect(page.locator(".journey-window strong")).toHaveText("Crystal Summit");
  await expect(stops.getByRole("button", { name: "910 m" })).toBeDisabled();
});

test("route discoveries advance across tabs and survive a stale write", async ({ page, context }) => {
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.locator("#tab-backgrounds").click();
  await page.getByText("Preview the route", { exact: true }).click();
  const arctic = page.getByRole("group", { name: "Preview location" }).getByRole("button", { name: "600 m", exact: true });
  await expect(arctic).toBeDisabled();
  const other = await context.newPage();
  await other.goto("/");
  await other.evaluate(() => localStorage.setItem("42tris.marathonDiscovered", "600"));
  await expect(arctic).toBeEnabled();
  await other.evaluate(() => localStorage.setItem("42tris.marathonDiscovered", "90"));
  await expect.poll(() => other.evaluate(() => localStorage.getItem("42tris.marathonDiscovered"))).toBe("600");
  await expect(arctic).toBeEnabled();
});

test("old discoveries keep the stops reached before the route changed", async ({ page }) => {
  await page.goto("/");
  for (const [saved, last, next] of [[960, 1050, 1120], [1080, 1050, 1120], [1200, 1260, 1350], [1860, 1790, 1890]]) {
    await page.evaluate(m => localStorage.setItem("42tris.marathonDiscovered", String(m)), saved);
    await page.reload();
    await page.locator("#nav-settings-button").click();
    await page.locator("#tab-backgrounds").click();
    await page.getByText("Preview the route", { exact: true }).click();
    const stops = page.getByRole("group", { name: "Preview location" });
    await expect(stops.getByRole("button", { name: last + " m" })).toBeEnabled();
    await expect(stops.getByRole("button", { name: next + " m" })).toBeDisabled();
  }
});

test("the route preview reaches the Moon and the last frame of the journey", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("42tris.marathonDiscovered", "2500"));
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.locator("#tab-backgrounds").click();
  await page.getByText("Preview the route", { exact: true }).click();
  const stops = page.getByRole("group", { name: "Preview location" });
  await stops.getByRole("button", { name: "1350 m" }).click();
  await expect(page.locator(".journey-window strong")).toHaveText("The Moon");
  await stops.getByRole("button", { name: "2500 m" }).click();
  await expect(page.locator(".journey-window strong")).toHaveText("Beyond");
  await expect(page.locator(".journey-window .journey-preview")).toHaveCSS("background-position-y", "100%");
});

test("practice visits the Solar System in order and loads every layer", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/debug?m=1470");
  const landscape = page.getByRole("combobox", { name: "Landscape" });
  const scene = page.locator("#marathon-scene .panorama");
  for (const [name, meters] of [["Mars", 1470], ["Jupiter", 1570], ["Saturn", 1680], ["Uranus", 1790], ["Neptune", 1890]] as const) {
    await landscape.selectOption({ label: name });
    await expect(scene).toHaveAttribute("data-place", name);
    await expect(page.getByRole("spinbutton", { name: "Scenery distance" })).toHaveValue(String(meters));
    const planet = scene.locator(":scope > div").nth(1);
    await expect(planet).toHaveCSS("background-repeat", "no-repeat");
    await expect(planet).toHaveCSS("background-image", new RegExp("/marathon/" + name.toLowerCase() + "\\.webp"));
    await scene.locator(":scope > div").evaluateAll(layers => Promise.all(layers.map(layer => {
      const image = new Image();
      image.src = getComputedStyle(layer).backgroundImage.slice(5, -2);
      return image.decode();
    })));
  }
});

test("a failed Beyond preload keeps Contact visible and retries the missing layer", async ({ page }) => {
  let attempts = 0;
  await page.route("**/marathon/lattice.webp", request => ++attempts === 1 ? request.abort() : request.continue());
  await page.goto("/debug?m=2499");
  const scene = page.locator("#marathon-scene .panorama");
  await expect.poll(() => attempts).toBeGreaterThan(0);
  await expect(scene).toHaveAttribute("data-place", "Contact");
  await page.keyboard.press("Space");
  await expect(scene.last()).toHaveAttribute("data-place", "Beyond");
  await expect(scene.last().locator(".lattice-lights [data-lit]")).toHaveCount(37);
  await expect(scene).toHaveCount(1, { timeout: 15000 });
  await expect(scene).toHaveAttribute("data-place", "Beyond");
  expect(attempts).toBeGreaterThan(1);
});

test("practice jumps through the route without changing a run or unlocking scenery", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("42tris.marathonDiscovered", "90"));
  await page.goto("/debug");
  const place = page.getByRole("combobox", { name: "Landscape" });
  const distance = page.getByRole("spinbutton", { name: "Scenery distance" });
  const chain = page.getByRole("slider", { name: "B2B lights" });
  const scene = page.locator("#marathon-scene .panorama");
  const lit = scene.locator(".lattice-lights [data-lit]");
  await expect(place.locator("option")).toHaveCount(25);
  await expect(scene).toHaveAttribute("data-place", "Beyond");
  await expect(lit).toHaveCount(37);
  await expect(page.locator("#b2b-count")).toHaveText("0");
  await expect(page.locator("#marathon-distance")).toHaveText("0 m");
  await chain.fill("19");
  await expect(lit).toHaveCount(19);
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await expect(lit).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(distance).toHaveValue("2501");
  await expect.poll(async () => (await positions(page))[0]).toBeLessThan(0);
  expect((await positions(page)).slice(1, 3)).toEqual([0, 0]);
  await place.selectOption({ label: "The Moon" });
  await expect(scene).toHaveAttribute("data-place", "The Moon");
  await expect(distance).toHaveValue("1350");
  await expect(page.locator("#marathon-distance")).toHaveText("1 m");
  await distance.fill("2499");
  await distance.press("Enter");
  await expect(scene).toHaveAttribute("data-place", "Contact");
  await page.keyboard.press("Space");
  await expect(distance).toHaveValue("2500");
  await expect(scene).toHaveCount(2);
  await expect(place).toHaveValue("2500");
  await page.locator("#home-button").click();
  await page.getByRole("button", { name: "Abandon game" }).click();
  await expect(page).toHaveURL("/");
  await expect(page).toHaveTitle("42tris");
  await expect(page.locator("#marathon-practice")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("42tris.marathonDiscovered"))).toBe("90");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(scene).toHaveAttribute("data-place", "Lantern Village");
  await expect(page.locator("#marathon-distance")).toHaveText("0 m");
});

test("practice honors deep links and keeps the selected stop on retry on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("42tris.marathonArctic", "false"));
  await page.goto("/debug?m=2309");
  const scene = page.locator("#marathon-scene .panorama");
  await expect(scene).toHaveAttribute("data-place", "The Signal");
  await expect(scene).toBeVisible();
  await page.getByRole("combobox", { name: "Landscape" }).selectOption({ label: "Beyond" });
  await page.keyboard.press("Space");
  await expect(page.locator("#marathon-distance")).toHaveText("1 m");
  await page.keyboard.press("r");
  await expect(scene).toHaveAttribute("data-place", "Beyond");
  await expect(page.locator("#marathon-distance")).toHaveText("0 m");
  await expect(page.getByRole("spinbutton", { name: "Scenery distance" })).toHaveValue("2500");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await page.evaluate(() => localStorage.getItem("42tris.marathonArctic"))).toBe("false");
});

test("Beyond practice previews contact after top-out without awarding a real chain", async ({ page }) => {
  await page.goto("/debug");
  const badge = page.locator("#contact-badge");
  await expect(page.locator(".lattice-lights [data-lit]")).toHaveCount(37);
  await expect(badge).toBeHidden();
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await expect(page.locator(".lattice-lights [data-lit]")).toHaveCount(0);
  for (let i = 0; i < 24; i++) await page.keyboard.press("Space");
  await expect(badge).toBeVisible();
  await expect(badge).toContainText("Contact established");
  await expect(badge).toContainText("Preview");
  await expect(badge).toContainText("2,500 m");
  await expect(page.locator("#result-max-b2b")).toHaveText("0");
  await page.locator("#retry-button").click();
  for (let i = 0; i < 24; i++) await page.keyboard.press("Space");
  await expect(page.locator("#marathon-result-grade")).toBeVisible();
  await expect(badge).toBeHidden();
});
