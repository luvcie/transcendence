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

test("Audio settings remember both channels and the CD case position", async ({ page }) => {
  await page.goto("/");
  const audio = await openAudio(page);
  const music = audio.getByRole("switch", { name: "Enable music" });
  const sounds = audio.getByRole("switch", { name: "Enable sound effects" });
  const show = audio.getByRole("switch", { name: "Show now playing" });
  const position = audio.getByRole("combobox", { name: "CD case position" });
  const musicVolume = audio.getByRole("slider", { name: "Music volume", exact: true });
  const soundVolume = audio.getByRole("slider", { name: "Sound effects volume", exact: true });

  await expect(music).toBeChecked();
  await expect(sounds).toBeChecked();
  await music.press("Space");
  await expect(music).not.toBeChecked();
  await expect(sounds).toBeChecked();
  await audio.getByText("Enable sound effects", { exact: true }).click();
  await expect(sounds).not.toBeChecked();

  await expect(position).toHaveValue("bottom-left");
  await position.press("ArrowDown");
  await expect(position).toHaveValue("top-right");
  await expect(position).toBeFocused();
  await expect(show).toBeChecked();
  await show.press("Space");
  await expect(position).toBeDisabled();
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
  await expect(show).not.toBeChecked();
  await expect(position).toBeDisabled();
  await show.press("Space");
  await expect(position).toBeEnabled();
  await expect(position).toHaveValue("top-right");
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

test("the music library validates links and keeps keyboard focus and the saved selection", async ({ page }) => {
  await page.route("https://www.youtube.com/oembed?**", route => route.fulfill({ json: { title: "Test track" } }));
  await page.goto("/");
  const audio = await openAudio(page);
  const link = audio.getByLabel("YouTube link");
  const note = audio.locator("#music-note");
  const destinations = audio.getByRole("group", { name: "Add to playlists" });
  const marathon = audio.getByRole("button", { name: /^Marathon\+ \(/ });
  const sprint = audio.getByRole("button", { name: /^Sprint \(/ });
  const zen = audio.getByRole("button", { name: /^Zen \(/ });
  const track = audio.getByRole("checkbox", { name: "Test track" });
  await expect(destinations.getByLabel("Marathon+")).toBeChecked();
  await destinations.getByLabel("Marathon+").press("Space");
  await destinations.getByLabel("Sprint").press("Space");
  await destinations.getByLabel("Zen").press("Space");
  await expect(audio.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await link.fill("bad link");
  await link.press("Enter");
  await expect(note).toHaveText("Paste a YouTube video link.");
  await expect(link).toBeFocused();
  await link.fill("youtu.be/aB_12-34567");
  await link.press("Enter");
  await expect(link).toHaveValue("");
  await expect(sprint).toHaveAttribute("aria-pressed", "true");
  await expect(track).toBeChecked();
  await expect(sprint).toHaveText("Sprint (2)");
  await audio.getByRole("button", { name: "Only play Test track in Sprint" }).press("Space");
  await expect(sprint).toHaveText("Sprint (1)");
  await zen.click();
  await expect(track).toBeChecked();
  await expect(zen).toHaveText("Zen (2)");
  await marathon.click();
  await expect(track).not.toBeChecked();
  await track.press("Space");
  await expect(track).toBeChecked();
  await expect(track).toBeFocused();
  await expect(marathon).toHaveText("Marathon+ (7)");
  await page.reload();
  await openAudio(page);
  await expect(track).toBeChecked();
  await audio.getByRole("button", { name: "Reset Marathon+ playlist" }).click();
  await expect(track).not.toBeChecked();
  await audio.getByRole("button", { name: "Select all tracks in Marathon+" }).click();
  await expect(track).toBeChecked();
  await expect(marathon).toHaveText("Marathon+ (9)");
  await audio.getByRole("button", { name: "Clear Marathon+ playlist" }).click();
  await expect(track).not.toBeChecked();
  await expect(audio.getByText("Music is off for Marathon+.")).toBeVisible();
  await audio.getByRole("button", { name: "Reset Marathon+ playlist" }).click();
  await expect(marathon).toHaveText("Marathon+ (6)");

  const list = audio.getByRole("list", { name: "Marathon+ playlist" });
  const initialFirst = await list.locator("li").first().locator("label").innerText();
  const handle = list.locator("li").first().locator(".music-drag-handle");
  await list.locator("li").nth(2).scrollIntoViewIfNeeded();
  const firstBox = await handle.boundingBox();
  const thirdBox = await list.locator("li").nth(2).boundingBox();
  await page.mouse.move(firstBox!.x + firstBox!.width / 2, firstBox!.y + firstBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(firstBox!.x + firstBox!.width / 2, thirdBox!.y + thirdBox!.height * 0.75, { steps: 6 });
  await page.mouse.up();
  await expect(list.locator("li").nth(2).locator("label")).toHaveText(initialFirst);

  const movedHandle = list.locator("li").nth(2).locator(".music-drag-handle");
  await movedHandle.focus();
  await page.keyboard.press("ArrowUp");
  await expect(list.locator("li").nth(1).locator("label")).toHaveText(initialFirst);
  await expect(list.locator("li").nth(1).locator(".music-drag-handle")).toBeFocused();

  await sprint.click();
  await expect(track).toBeChecked();
  await track.press("Space");
  await expect(audio.getByText("Music is off for Sprint.")).toBeVisible();
  await track.press("Space");
  await expect(track).toBeChecked();
  await link.fill("https://www.youtube.com/watch?v=aB_12-34567");
  await audio.getByRole("button", { name: "Add track" }).click();
  await expect(note).toHaveText("That track is already in your library.");
  await page.reload();
  await openAudio(page);
  await expect(audio.getByRole("list", { name: "Marathon+ playlist" }).locator("li").nth(1).locator("label")).toHaveText(initialFirst);
  await sprint.click();
  await audio.getByRole("button", { name: "Remove Test track" }).press("Enter");
  await expect(track).toHaveCount(0);
  await expect(audio.getByRole("checkbox", { name: /DJ Technetium/ })).toBeChecked();
  await expect(zen).toHaveText("Zen (1)");
  await expect(audio.getByRole("heading", { name: /Music library/ })).toBeFocused();
});

test("the music library fits narrow screens and can save an unassigned track", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.route("https://www.youtube.com/oembed?**", route => route.fulfill({ json: { title: "LongTitle".repeat(20) } }));
  await page.goto("/");
  const audio = await openAudio(page);
  await audio.getByRole("group", { name: "Add to playlists" }).getByLabel("Marathon+").click();
  await audio.getByLabel("YouTube link").fill("youtu.be/aB_12-34567");
  await audio.getByRole("button", { name: "Save to library" }).click();
  const track = audio.getByRole("checkbox", { name: /^LongTitle/ });
  await expect(track).toBeVisible();
  await expect(track).not.toBeChecked();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("dragging at the edge scrolls a long playlist and Escape cancels a move", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 580 });
  await page.addInitScript(() => {
    const tracks = Array.from({ length: 20 }, (_, i) => ({ videoId: String(i).padStart(11, "0"), title: `Track ${i}` }));
    localStorage.setItem("42tris.music-library.v1", JSON.stringify({ tracks, selected: null }));
  });
  await page.goto("/");
  const audio = await openAudio(page);
  const list = audio.getByRole("list", { name: "Marathon+ playlist" });
  const rows = list.getByRole("listitem");
  const handle = list.getByRole("button", { name: "Reorder Track 0", exact: true });
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(350, 105);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await expect(rows.first()).toContainText("Track 0");
  await expect(list).not.toHaveClass(/is-dragging/);

  await handle.hover();
  const bounds = await dialog.boundingBox();
  await page.mouse.down();
  await page.mouse.move(350, bounds!.y + bounds!.height - 8);
  await expect(rows.last()).toBeInViewport({ ratio: 0.95, timeout: 10000 });
  await page.mouse.up();
  await expect(rows.last()).toContainText("Track 0");
  await expect(list.getByRole("checkbox", { name: "Track 0", exact: true })).toBeChecked();
});
