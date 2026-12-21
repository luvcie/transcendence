/** The cross-section of a square beam: its direction d and two sides p and q, each `half` long. */
export interface BeamBasis {
  d: [number, number, number];
  p: [number, number, number];
  q: [number, number, number];
}

/**
 * Directions for a square-section beam from a to b. A zero-length beam has
 * no direction of its own, so it gets one (straight up) before anything is
 * divided: every component of the result is always finite.
 */
export function beamBasis(ax: number, ay: number, az: number, bx: number, by: number, bz: number, half: number): BeamBasis {
  let dx = bx - ax, dy = by - ay, dz = bz - az;
  const length = Math.hypot(dx, dy, dz);
  if (length > 0) { dx /= length; dy /= length; dz /= length; } else { dx = 0; dy = 1; dz = 0; }
  // A side perpendicular to d: d × y, or d × x when d is near vertical (d × y would be tiny).
  let px = -dz, py = 0, pz = dx;
  if (Math.abs(dy) > 0.9) { px = 0; py = dz; pz = -dy; }
  const pl = Math.hypot(px, py, pz);
  px = (px / pl) * half; py = (py / pl) * half; pz = (pz / pl) * half;
  return { d: [dx, dy, dz], p: [px, py, pz], q: [dy * pz - dz * py, dz * px - dx * pz, dx * py - dy * px] };
}
