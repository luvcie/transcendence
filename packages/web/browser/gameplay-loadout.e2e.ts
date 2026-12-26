import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";

test("desktop gameplay shows the active skin and sound pack and follows changes", async ({ page }) => {
  const sheet = new PNG({ width: 270, height: 30 });
  await page.route("https://i.imgur.com/XcnWlC6.png", route => route.fulfill({ contentType: "image/png", body: PNG.sync.write(sheet), headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.locator("#gameplay-loadout")).toBeHidden();
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  const loadout = page.locator("#gameplay-loadout");
  await expect(loadout).toBeVisible();
  await expect(loadout).toHaveText("Skin: Classic SFX: Silent");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("tab", { name: "SFX" }).click();
  await dialog.getByRole("button", { name: "Use Ice only" }).click();
  await expect(loadout).toHaveText("Skin: Classic SFX: Ice only");
  await dialog.getByRole("tab", { name: "Skins" }).click();
  await dialog.getByLabel("Search skins").fill("TETR.IO");
  await dialog.getByRole("button", { name: "Use TETR.IO", exact: true }).click();
  await expect(loadout).toHaveText("Skin: TETR.IO SFX: Ice only");
  await dialog.getByRole("tab", { name: "Audio" }).click();
  await dialog.getByRole("switch", { name: "Enable sound effects" }).focus();
  await page.keyboard.press("Space");
  await expect(loadout).toHaveText("Skin: TETR.IO SFX: Ice only (muted)");
  await page.keyboard.press("Escape");
  await expect(loadout).toBeVisible();
  await page.goto("/");
  await expect(loadout).toBeHidden();
});

test("the gameplay loadout stays hidden on phones", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("button", { name: /^Marathon\+/ }).click();
    await expect(page.locator("#board")).toBeVisible();
    await expect(page.locator("#gameplay-loadout")).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  } finally { await context.close(); }
});

test("the loadout does not overlap Marathon+ status in windowed desktop sizes", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("42tris.loadoutPosition", "bottom"));
  for (const viewport of [{ width: 1160, height: 684 }, { width: 1280, height: 800 }, { width: 960, height: 560 }, { width: 720, height: 480 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: /^Marathon\+/ }).click();
    await page.evaluate(() => {
      for (const id of ["marathon-frost-wrap", "marathon-ice-wrap"]) document.getElementById(id)!.hidden = false;
      document.getElementById("marathon-frost")!.textContent = "999";
      document.getElementById("marathon-ice")!.textContent = "99";
    });
    const loadout = page.locator("#gameplay-loadout");
    const hud = page.locator("#marathon-hud");
    await expect(loadout).toBeVisible();
    await expect(hud).toBeVisible();
    const info = await loadout.boundingBox();
    const status = await hud.boundingBox();
    expect(info).not.toBeNull();
    expect(status).not.toBeNull();
    expect(info!.y).toBeGreaterThanOrEqual(status!.y + status!.height);
    expect(info!.y + info!.height).toBeLessThanOrEqual(viewport.height);
  }
});

test("status text remains painted below the board before and after starting", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("42tris.loadoutPosition", "bottom"));
  await page.setViewportSize({ width: 1138, height: 684 });
  for (const mode of ["marathon", "sprint"]) {
    await page.goto("/");
    await page.evaluate(() => document.getElementById("gameplay-background")!.setAttribute("src", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL6OwAAAABJRU5ErkJggg=="));
    if (mode === "marathon") await page.getByRole("button", { name: /^Marathon\+/ }).click();
    else {
      await page.getByRole("button", { name: /^Sprint 40L\b/ }).click();
      await page.getByRole("group", { name: "Sprint 40L options" }).getByRole("button", { name: "Play", exact: true }).click();
    }
    // The board itself, rather than a presumed matching HUD height, must determine the next row.
    await page.locator(".game-layout").evaluate(el => (el as HTMLElement).style.setProperty("--hud-height", "calc(2 * round(nearest, var(--board), 10 * var(--device-pixel, 1px)) - 30px)"));
    for (const phase of ["waiting", "running"]) {
      if (phase === "running") await page.keyboard.press("ArrowLeft");
      const selector = phase === "waiting" ? "#zen-status" : "#gameplay-loadout";
      const text = page.locator(selector);
      await expect(text).toBeVisible();
      const board = (await page.locator(".board-frame").boundingBox())!;
      const bounds = (await text.boundingBox())!;
      expect(bounds.y).toBeGreaterThanOrEqual(board.y + board.height + (phase === "running" ? 10 : 6));
      expect(Math.abs(bounds.x + bounds.width / 2 - board.x - board.width / 2)).toBeLessThan(3);
      const before = PNG.sync.read(await page.screenshot({ animations: "disabled" }));
      await text.evaluate(el => (el as HTMLElement).style.visibility = "hidden");
      const after = PNG.sync.read(await page.screenshot({ animations: "disabled" }));
      await text.evaluate(el => (el as HTMLElement).style.visibility = "");
      let changed = 0;
      for (let y = Math.floor(bounds.y); y < Math.ceil(bounds.y + bounds.height); y++) {
        for (let x = Math.floor(board.x); x < Math.ceil(board.x + board.width); x++) {
          const i = (y * before.width + x) * 4;
          if (before.data[i] !== after.data[i] || before.data[i + 1] !== after.data[i + 1] || before.data[i + 2] !== after.data[i + 2]) changed++;
        }
      }
      expect(changed).toBeGreaterThan(10);
    }
  }
});


test("loadout settings persist and left placement clears the music card and board", async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 684 });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-loadout-position", "right");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByLabel("Position", { exact: true }).selectOption("left");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  const label = page.locator("#gameplay-loadout");
  const board = page.locator(".board-frame");
  await expect(label).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-loadout-position", "left");
  const box = (await label.boundingBox())!, boardBox = (await board.boundingBox())!;
  expect(box.width).toBeGreaterThan(80);
  expect(box.x + box.width).toBeLessThan(boardBox.x);
  expect(box.y + box.height).toBeLessThanOrEqual(684);
  const skin = (await label.locator("[data-skin]").boundingBox())!;
  const sound = (await label.locator("[data-sfx]").boundingBox())!;
  expect(sound.y).toBeGreaterThanOrEqual(skin.y + skin.height);
  await page.evaluate(() => { const music = document.getElementById("now-playing")!; music.hidden = false; music.dataset.position = "bottom-left"; });
  await label.locator("[data-skin]").evaluate(el => el.textContent = "Skin: " + "Long name ".repeat(20));
  expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const musicBox = (await page.locator("#now-playing").boundingBox())!;
  expect(musicBox.y + musicBox.height).toBeLessThanOrEqual(box.y);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByLabel("Position", { exact: true }).selectOption("bottom");
  await expect(page.locator("html")).toHaveAttribute("data-loadout-position", "bottom");
  await settings.getByLabel("Show skin and SFX").uncheck();
  await expect(label).toBeHidden();
  await expect(settings.getByLabel("Position", { exact: true })).toBeDisabled();
  await page.reload();
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(label).toBeHidden();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(settings.getByLabel("Position", { exact: true })).toHaveValue("bottom");
  await settings.getByLabel("Show skin and SFX").check();
  await expect(label).toBeVisible();
  await page.keyboard.press("Escape");
  const bottom = (await label.boundingBox())!, afterBoard = (await board.boundingBox())!;
  expect(bottom.y).toBeGreaterThanOrEqual(afterBoard.y + afterBoard.height);
});


test("top-right default and bottom-left labels remain clear of the board and header in smaller desktop windows", async ({ page }) => {
  for (const position of ["right", "left"]) {
    if (position === "left") await page.addInitScript(() => localStorage.setItem("42tris.loadoutPosition", "left"));
    for (const viewport of [{ width: 720, height: 480 }, { width: 960, height: 560 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(viewport);
      await page.goto("/");
      await page.getByRole("button", { name: /^Marathon\+/ }).click();
      await expect(page.locator("html")).toHaveAttribute("data-loadout-position", position);
      const label = (await page.locator("#gameplay-loadout").boundingBox())!;
      const panel = (await page.locator(".playfield").boundingBox())!;
      expect(label.width).toBeGreaterThan(50);
      expect(label.y + label.height).toBeLessThanOrEqual(viewport.height);
      if (position === "left") expect(label.x + label.width).toBeLessThanOrEqual(panel.x);
      else {
        const header = (await page.locator(".app-header").boundingBox())!;
        const settings = (await page.getByRole("button", { name: "Settings", exact: true }).boundingBox())!;
        expect(label.x).toBeGreaterThanOrEqual(panel.x + panel.width);
        expect(label.x + label.width).toBeLessThanOrEqual(viewport.width);
        expect(label.y).toBeGreaterThanOrEqual(header.y + header.height);
        expect(label.y).toBeGreaterThanOrEqual(settings.y + settings.height);
        expect(label.x + label.width).toBeCloseTo(settings.x + settings.width, 0);
      }
    }
  }
});
