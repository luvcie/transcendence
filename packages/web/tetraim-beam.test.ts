import { expect, test } from "bun:test";
import { beamBasis } from "./src/tetraim/beam";

const finite = (b: ReturnType<typeof beamBasis>) => [...b.d, ...b.p, ...b.q].every(Number.isFinite);
const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

test("a zero-length beam still gets a finite cross-section", () => {
  const b = beamBasis(3, 1.5, -2, 3, 1.5, -2, 0.02);
  expect(finite(b)).toBe(true);
  expect(Math.hypot(...b.p)).toBeCloseTo(0.02);
  expect(Math.hypot(...b.q)).toBeCloseTo(0.02);
});

test("beam sides are perpendicular to the beam and to each other", () => {
  for (const [bx, by, bz] of [[10, 0, 0], [0, 10, 0], [0, -10, 0], [3, 4, -12], [0, 0, 1e-9], [1, 10, 0], [-2, -10, 3], [0, 10, 1]] as const) {
    const b = beamBasis(0, 0, 0, bx, by, bz, 0.5);
    expect(finite(b)).toBe(true);
    expect(dot(b.d, b.p)).toBeCloseTo(0);
    expect(dot(b.d, b.q)).toBeCloseTo(0);
    expect(dot(b.p, b.q)).toBeCloseTo(0);
    expect(Math.hypot(...b.p)).toBeCloseTo(0.5);
    expect(Math.hypot(...b.q)).toBeCloseTo(0.5);
  }
});
