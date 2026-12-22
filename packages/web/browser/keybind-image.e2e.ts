import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";
import { readFile } from "node:fs/promises";

test("keyboard preview follows edits and exports the same PNG by download and clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.getByRole("button", { name: "Show keyboard image" }).click();
  const preview = page.locator("#keybind-preview");
  const png = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expect(preview).toBeVisible();
  const original = await png();
  await page.getByRole("button", { name: "Hold, key 2" }).click();
  await page.keyboard.press("F8");
  await expect(preview).toHaveAccessibleName(/Hold: F8, Shift/);
  const bound = await png();
  expect(bound).not.toBe(original);
  const box = (await preview.boundingBox())!;
  const leftShift = { position: { x: box.width * 0.06, y: box.height * 0.75 } };
  await preview.click(leftShift);
  expect(await png()).not.toBe(bound);
  await preview.click(leftShift);
  expect(await png()).toBe(bound);
  await preview.click(leftShift);
  await page.getByRole("switch", { name: "Light theme" }).check();
  const updated = await png();

  const downloaded = page.waitForEvent("download");
  await page.locator("#keybind-download").click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("42tris-keybinds.png");
  expect((await readFile(await file.path())).toString("base64")).toBe(updated.split(",")[1]);

  const copy = page.getByRole("button", { name: "Copy image" });
  const status = page.locator("#keybind-image-note");
  await copy.click();
  await expect(status).toHaveText("Image copied.");
  expect(await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bitmap = await createImageBitmap(await item.getType("image/png"));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return canvas.toDataURL();
  })).toBe(updated);

  await page.evaluate(() => { navigator.clipboard.write = async () => { throw new DOMException("Denied", "NotAllowedError"); }; });
  await copy.click();
  await expect(status).toContainText("Use Download");
  await page.getByRole("button", { name: "Hide keyboard image" }).click();
  await expect(preview).toBeHidden();
  await page.getByRole("button", { name: "Show keyboard image" }).click();
  expect(await png()).not.toBe(updated);
  await page.getByRole("switch", { name: "Light theme" }).uncheck();
  expect(await png()).toBe(bound);
});

test("downloads default to Tokyo Night and switch to cream and apricot", async ({ page }) => {
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.getByRole("button", { name: "Show keyboard image" }).click();
  await expect(page.locator("#keybind-layout")).toHaveValue("75% ANSI");
  await expect(page.locator("#keybind-keymap")).toHaveValue("QWERTY");
  const light = page.getByRole("switch", { name: "Light theme" });
  await expect(light).not.toBeChecked();
  const download = async () => {
    const file = page.waitForEvent("download");
    await page.locator("#keybind-download").click();
    return PNG.sync.read(await readFile(await (await file).path()));
  };
  const dark = await download();
  await light.check();
  const pale = await download();
  for (const [image, body, key, highlight] of [
    [dark, "1a1b26", "2a2e40", "bb9af7"],
    [pale, "e6dac5", "faf3e6", "edb47e"],
  ] as const) {
    expect([image.width, image.height]).toEqual([884, 344]);
    const pixel = (x: number, y: number) => image.data.toString("hex", (y * image.width + x) * 4, (y * image.width + x) * 4 + 3);
    expect(pixel(0, 0)).toBe(body);
    expect(pixel(160, 40)).toBe(key);
    expect(pixel(54, 20)).toBe(highlight);
  }
});

test("choosing a layout updates the export and only bound keys play feedback when enabled", async ({ page }) => {
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      document.body.dataset.plays = String(Number(document.body.dataset.plays ?? 0) + 1);
      start.apply(this, args);
    };
  });
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.locator("#keybind-image-toggle").click();
  const picker = page.getByRole("combobox", { name: "Keyboard", exact: true });
  await expect(picker.locator("option")).toHaveCount(22);
  await picker.selectOption("60% ANSI");
  await expect(page.locator("#keybind-missing")).toContainText("←, →, ↓, ↑, Esc");
  const preview = page.locator("#keybind-preview");
  const box = (await preview.boundingBox())!;
  const click = (x: number) => preview.click({ position: { x: box.width * x, y: box.height * 0.7 } });
  await click(0.6);
  await click(0.06);
  await expect(page.locator("body")).toHaveAttribute("data-plays", "1");
  await click(0.06);
  await expect(page.locator("body")).toHaveAttribute("data-plays", "2");
  await picker.selectOption("ZSA Voyager + Navigator Trackball");
  const split = (await preview.boundingBox())!;
  const tap = (x: number, y: number) => preview.click({ position: { x: split.width * x, y: split.height * y } });
  // the gap between the navigator arm and backspace stays clear along the thumb key.
  const navigator = PNG.sync.read(Buffer.from(await preview.evaluate((c: HTMLCanvasElement) => c.toDataURL().split(",")[1]), "base64"));
  for (let y = 316; y <= 365; y++) {
    const x = Math.round(494 + (y - 330) * 0.544);
    const offset = (y * navigator.width + x) * 4;
    expect(navigator.data.toString("hex", offset, offset + 3)).toBe("1a1b26");
  }
  await tap(0.534, 0.49);
  await tap(0.648, 0.74);
  await expect(preview).toHaveAccessibleName(/Hard drop: None shown/);
  await expect(page.locator("body")).toHaveAttribute("data-plays", "3");
  await page.locator("#keybind-light").check();
  await expect(preview).toHaveAccessibleName(/Hard drop: None shown/);
  const saved = page.waitForEvent("download");
  await page.locator("#keybind-download").click();
  const actual = await readFile(await (await saved).path());
  expect(actual.toString("base64")).toBe(await preview.evaluate((c: HTMLCanvasElement) => c.toDataURL().split(",")[1]));
  await picker.selectOption("60% ANSI");
  await page.locator("#tab-audio").click();
  await page.getByRole("switch", { name: "Enable sound effects" }).press("Space");
  await page.locator("#tab-general").click();
  await click(0.06);
  const download = page.waitForEvent("download");
  await page.locator("#keybind-download").click();
  const image = PNG.sync.read(await readFile(await (await download).path()));
  expect([image.width, image.height]).toEqual([830, 290]);
  await picker.selectOption("ThinkPad T480 (US)");
  await expect(page.locator("#keybind-missing")).toBeHidden();
  await expect(page.locator("body")).toHaveAttribute("data-plays", "3");
});

test("the first preview waits for the embedded face and stays exportable if loading fails", async ({ page }) => {
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.evaluate(() => {
    const load = document.fonts.load.bind(document.fonts);
    document.fonts.load = async (font, text) => {
      await new Promise(resolve => window.addEventListener("release-font", resolve, { once: true }));
      return load(font, text);
    };
  });
  const button = page.locator("#keybind-image-toggle");
  const preview = page.locator("#keybind-preview");
  await button.click();
  await expect(preview).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("release-font")));
  await expect(preview).toBeVisible();
  expect(await page.evaluate(() => [...document.fonts].some(f => f.family === "KeycapArchivo" && f.status === "loaded"))).toBe(true);
  const original = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());

  await page.reload();
  await page.evaluate(() => { document.fonts.load = async () => { throw new Error("Font unavailable"); }; });
  await page.locator("#nav-settings-button").click();
  await button.click();
  await expect(preview).toBeVisible();
  const fallback = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  expect(fallback).not.toBe(original);
  const download = page.waitForEvent("download");
  await page.locator("#keybind-download").click();
  expect((await readFile(await (await download).path())).toString("base64")).toBe(fallback.split(",")[1]);
});

test("keymaps affect the image only and the player preset still loads Ashley's bindings", async ({ page }) => {
  await page.goto("/");
  await page.locator("#nav-settings-button").click();
  await page.locator("#keybind-image-toggle").click();
  const map = page.getByRole("combobox", { name: "Keymap", exact: true });
  const preview = page.locator("#keybind-preview");
  const saved = () => page.evaluate(() => localStorage.getItem("42tris.keybinds"));
  const before = await saved();
  await expect(map).toHaveValue("QWERTY");
  await map.selectOption("Dvorak");
  const box = (await preview.boundingBox())!;
  // dvorak r occupies the qwerty o position.
  await preview.click({ position: { x: box.width * 550 / 884, y: box.height * 145 / 344 } });
  await expect(preview).toHaveAccessibleName(/Restart: None shown/);
  const download = page.waitForEvent("download");
  await page.locator("#keybind-download").click();
  const image = await readFile(await (await download).path());
  expect(image.toString("base64")).toBe(await preview.evaluate((c: HTMLCanvasElement) => c.toDataURL().split(",")[1]));
  await page.locator("#keybind-layout").selectOption("Corne (crkbd)");
  await page.locator("#keybind-light").check();
  await expect(map).toHaveValue("Dvorak");
  expect(await saved()).toBe(before);
  await page.getByRole("button", { name: "Load player keybinds" }).click();
  await expect.poll(async () => JSON.parse((await saved()) ?? "null")).toMatchObject({ left: ["a", ""], restart: ["backspace", ""] });
});
