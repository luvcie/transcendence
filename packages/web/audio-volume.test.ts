import { expect, test } from "bun:test";
import { levelToVolume, quietVolumeToLevel, VolumeSteps, volumeToLevel } from "./src/audio-volume";

test("the normal range takes two-thirds of the meter and boost takes the remaining third", () => {
  for (const volume of [0, 0.01, 0.5, 1, 1.01, 1.5, 2]) {
    expect(levelToVolume(volumeToLevel(volume))).toBeCloseTo(volume);
  }
  expect(volumeToLevel(1)).toBe(1);
  expect(volumeToLevel(2)).toBe(1.5);
});

test("volume steps are 1%, bounded and without floating point drift", () => {
  const steps = new VolumeSteps();
  expect(steps.step(0, -1, 0)).toBe(0);
  expect(steps.step(0, 1, 0)).toBe(0.01);
  expect(steps.step(0.55, 1, 0)).toBe(0.56);
  expect(steps.step(0.56, -1, 0)).toBe(0.55);
  expect(steps.step(0.999, 1, 0)).toBe(1);
  expect(steps.step(1.01, -1, 0)).toBe(1);
  expect(steps.step(2, 1, 0)).toBe(2);
});

test("both channels share the 500 ms boost pause and it rearms after three seconds", () => {
  const steps = new VolumeSteps();
  expect(steps.step(0.99, 1, 0)).toBe(1);
  expect(steps.step(1, 1, 1000)).toBe(1);
  expect(steps.step(1, 1, 1499)).toBe(1);
  expect(steps.step(1, 1, 1500)).toBe(1.01);
  expect(steps.step(1, 1, 1500)).toBe(1.01);
  expect(steps.step(1.01, 1, 1501)).toBe(1.02);
  expect(steps.step(1, 1, 4500)).toBe(1);
  expect(steps.step(1, 1, 5000)).toBe(1.01);
});

test("the quiet range occupies a quarter of both volume meters", () => {
  expect(quietVolumeToLevel(0)).toBe(0);
  expect(quietVolumeToLevel(0.1)).toBeCloseTo(0.375);
  expect(quietVolumeToLevel(1)).toBeCloseTo(1);
  expect(quietVolumeToLevel(2)).toBe(1.5);
  let previous = -1;
  for (let i = 0; i <= 200; i++) {
    const level = quietVolumeToLevel(i / 100);
    expect(level).toBeGreaterThanOrEqual(previous); previous = level;
  }
});
