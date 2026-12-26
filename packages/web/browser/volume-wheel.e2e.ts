import { expect, test } from "@playwright/test";

test("scrolling a volume bar changes only that channel", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: /^Marathon\+/ }).click();
  await expect(page.locator("#board")).toBeVisible();
  const sfx = page.locator("#volume-overlay-sfx");
  const music = page.locator("#volume-overlay-music");
  const sfxInitial = await sfx.getAttribute("aria-valuenow");
  const musicInitial = await music.getAttribute("aria-valuenow");
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, -100);
  await expect(sfx).toBeVisible();
  await expect(sfx).not.toHaveAttribute("aria-valuenow", sfxInitial!);
  await expect(music).not.toHaveAttribute("aria-valuenow", musicInitial!);
  async function scrollAt(locator: typeof sfx) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.wheel(0, 100);
  }
  let sfxBefore = await sfx.getAttribute("aria-valuenow");
  let musicBefore = await music.getAttribute("aria-valuenow");
  await scrollAt(sfx);
  await expect(sfx).not.toHaveAttribute("aria-valuenow", sfxBefore!);
  await expect(music).toHaveAttribute("aria-valuenow", musicBefore!);
  sfxBefore = await sfx.getAttribute("aria-valuenow");
  musicBefore = await music.getAttribute("aria-valuenow");
  await scrollAt(music);
  await expect(music).not.toHaveAttribute("aria-valuenow", musicBefore!);
  await expect(sfx).toHaveAttribute("aria-valuenow", sfxBefore!);
});
