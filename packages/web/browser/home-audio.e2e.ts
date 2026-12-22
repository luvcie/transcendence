import { expect, test, type Page } from "@playwright/test";

for (const [mode, modeId, firstOption] of [
  ["Sprint 40L", "sprint", "Reset on finesse fault"],
  ["Zen", "zen", "Sound on finesse fault"],
]) {
  test(`${mode} options support keyboard navigation and remember changes`, async ({ page }) => {
    await page.goto("/");
    const card = page.getByRole("button", { name: new RegExp(`^${mode}\\b`) });
    const options = page.getByRole("group", { name: `${mode} options`, exact: true });
    const checkbox = options.getByRole("checkbox", { name: firstOption, exact: true });
    const frontFace = page.locator(`#${modeId}-card-front`);
    const backFace = page.locator(`#${modeId}-card-back`);

    await expect(backFace).toBeHidden();
    await card.press("Enter");
    await expect(options).toBeVisible();
    await expect(frontFace).toBeHidden();
    await expect(checkbox).toBeFocused();
    await expect(checkbox).not.toBeChecked();

    await page.keyboard.press("Space");
    await expect(checkbox).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(backFace).toBeHidden();
    await expect(card).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(checkbox).toBeChecked();
    await page.reload();
    await card.click();
    await expect(checkbox).toBeChecked();
  });
}

async function openAudio(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("tab", { name: "Audio" }).click();
  return dialog.getByRole("tabpanel", { name: "Audio" });
}

test("Audio switches and volume sliders update and save both channels", async ({ page }) => {
  await page.goto("/");
  const audio = await openAudio(page);
  const music = audio.getByRole("switch", { name: "Enable Zen music" });
  const sounds = audio.getByRole("switch", { name: "Enable sound effects" });
  const musicVolume = audio.getByRole("slider", { name: "Music volume", exact: true });
  const soundVolume = audio.getByRole("slider", { name: "Sound effects volume", exact: true });

  await expect(music).toBeChecked();
  await expect(sounds).toBeChecked();
  await music.press("Space");
  await expect(music).not.toBeChecked();
  await expect(sounds).toBeChecked();
  await audio.getByText("Enable sound effects", { exact: true }).click();
  await expect(sounds).not.toBeChecked();

  await musicVolume.press("End");
  await expect(musicVolume).toHaveAttribute("aria-valuetext", "200%");
  await soundVolume.press("ArrowRight");
  await expect(soundVolume).toHaveAttribute("aria-valuetext", "51%");

  await expect.poll(() => page.evaluate(() => {
    const music = JSON.parse(localStorage.getItem("42tris.music.v1") ?? "null");
    const sounds = JSON.parse(localStorage.getItem("42tris.sounds.v1") ?? "null");
    return [music?.enabled, music?.volume, sounds?.enabled, sounds?.volume];
  })).toEqual([false, 2, false, 0.51]);

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused();

  await page.reload();
  await openAudio(page);
  await expect(music).not.toBeChecked();
  await expect(sounds).not.toBeChecked();
  await expect(musicVolume).toHaveAttribute("aria-valuetext", "200%");
  await expect(soundVolume).toHaveAttribute("aria-valuetext", "51%");
});

test("Ice only sound pack can be selected and survives reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("tab", { name: "SFX" }).click();
  await dialog.getByRole("button", { name: "Use Ice only" }).click();
  await expect(dialog.locator("#sound-selected")).toHaveText("Selected: Ice only");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("42tris.sounds.v1") ?? "null")?.active)).toBe("ice-only");
  await page.reload();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await dialog.getByRole("tab", { name: "SFX" }).click();
  await expect(dialog.locator("#sound-selected")).toHaveText("Selected: Ice only");
});
