import { expect, test } from "@playwright/test";

test("the selected Marathon+ ice recordings are served and decode", async ({ page }) => {
  await page.goto("/");
  const sounds = await page.evaluate(async () => {
    const audio = new AudioContext();
    try {
      return await Promise.all(["damage-21", "damage-22", "damage-23", "damage-24", "shatter-9"].map(async name => {
        const response = await fetch(`/sounds/ice/${name}.ogg`);
        if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
        const decoded = await audio.decodeAudioData(await response.arrayBuffer());
        return { name, duration: decoded.duration };
      }));
    } finally { await audio.close(); }
  });
  for (const sound of sounds) {
    expect(sound.duration).toBeGreaterThanOrEqual(0.5);
    expect(sound.duration).toBeLessThanOrEqual(sound.name.startsWith("damage") ? 1 : 1.5);
  }
});
