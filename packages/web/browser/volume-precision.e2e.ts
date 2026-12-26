import { expect, test, type Page } from "@playwright/test";

async function start(page: Page, mode: "Zen" | "Sprint 40L") {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("42tris.music.v1", JSON.stringify({ enabled: true, volume: 0 }));
    localStorage.setItem("42tris.sounds.v1", JSON.stringify({ active: "silent", enabled: true, volume: 0, customs: [] }));
  });
  await page.goto("/");
  await page.getByRole("button", { name: new RegExp(`^${mode}\\b`) }).click();
  await page.getByRole("group", { name: `${mode} options`, exact: true }).getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#board")).toBeVisible();
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, -100);
  await expect(page.locator("#volume-overlay-music")).toBeVisible();
}

async function scrollBar(page: Page, id: "music" | "sfx") {
  const box = await page.locator(`#volume-overlay-${id}`).boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.wheel(0, -100);
}

for (const mode of ["Zen", "Sprint 40L"] as const) {
  test(`${mode}: both quiet channels scroll together in 1% steps and can be adjusted separately`, async ({ page }) => {
    await start(page, mode);
    const music = page.locator("#volume-overlay-music");
    const sfx = page.locator("#volume-overlay-sfx");
    await expect(music).toHaveAttribute("aria-valuetext", "1%");
    await expect(sfx).toHaveAttribute("aria-valuetext", "1%");
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -20);
    await expect(music).toHaveAttribute("aria-valuetext", "1%");
    await expect(sfx).toHaveAttribute("aria-valuetext", "1%");
    await page.mouse.wheel(0, -20);
    await expect(music).toHaveAttribute("aria-valuetext", "2%");
    await expect(sfx).toHaveAttribute("aria-valuetext", "2%");
    await scrollBar(page, "music");
    await expect(music).toHaveAttribute("aria-valuetext", "3%");
    await expect(sfx).toHaveAttribute("aria-valuetext", "2%");
    await scrollBar(page, "sfx");
    await expect(music).toHaveAttribute("aria-valuetext", "3%");
    await expect(sfx).toHaveAttribute("aria-valuetext", "3%");
    for (const bar of [music, sfx]) {
      await expect(bar).toHaveAttribute("data-volume-value", "3%");
      expect(await bar.locator(".volume-bar").evaluate(el => getComputedStyle(el).backgroundImage)).toContain("255, 255, 255");
    }
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("42tris.music.v1") ?? "{}").volume)).toBe(0.03);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("42tris.sounds.v1") ?? "{}").volume)).toBe(0.03);
  });
}
