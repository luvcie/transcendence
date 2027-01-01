// Render the Beyond plates and the separate results medal offline.
import { execFileSync } from "node:child_process";
import { latticeNodes, latticeOffset as point, symbolCenter } from "../packages/web/src/marathon-route.ts";
const { x: cx, y: cy } = symbolCenter;
const W = 2280,
  H = 720,
  tau = 2 * Math.PI;
const { sin, cos, hypot, min, max, abs, round, exp } = Math;
const clamp = (t) => max(0, min(1, t));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * clamp(t));
const rgb = (s) => s.match(/../g).map((c) => parseInt(c, 16));
const gold = rgb("ffd268"),
  light = rgb("fff7c0"),
  white = rgb("fffefa"),
  blue = rgb("7beaff");
const field = Buffer.alloc(W * H * 4);
function put(x, y, c, a = 1) {
  const k = ((cy + round(y)) * W + cx + round(x)) * 4;
  if (k < 0 || k >= field.length || a < 0.001) return;
  const t = clamp(a),
    alpha = t + ((1 - t) * field[k + 3]) / 255;
  for (let i = 0; i < 3; i++) field[k + i] = round(field[k + i] + ((c[i] - field[k + i]) * t) / alpha);
  field[k + 3] = round(alpha * 255);
}
function glow(x, y, r, c, a) {
  for (let j = -r; j <= r; j++)
    for (let i = -r; i <= r; i++) {
      const d = hypot(i, j) / r;
      if (d < 1) put(x + i, y + j, c, a * (1 - d) ** 2);
    }
}
function bead(x, y, r, amp = 1) {
  glow(x, y, round(r * 5), gold, 0.52 * amp);
  glow(x, y, round(r * 2), gold, 0.92 * amp);
  for (let i = -r; i <= r; i++)
    for (let j = -r; j <= r; j++) {
      const d = hypot(i, j);
      put(x + i, y + j, mix(white, gold, (d / r) ** 3), amp * clamp(r + 0.5 - d));
    }
}
function backdrop() {
  field.fill(0);
  let seed = 4197;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const dark = rgb("080e40"),
    lit = rgb("164eb0"),
    edge = rgb("629bff");
  for (let x = -334; x <= 334; x++)
    for (let y = -288; y <= 334; y++) {
      const a = Math.atan2(y, x),
        r = hypot(x, y);
      const f = clamp((330 - r) / 139);
      const rim = exp(-(((r - 182) / 69) ** 2));
      const ray = (0.5 + 0.5 * cos(a * 32)) ** 6;
      put(x, y, mix(dark, lit, 0.14 + 0.39 * rim + 0.11 * cos(a * 8)), 0.96 * f * f * (3 - 2 * f));
      put(x, y, edge, ray * rim * 0.22);
    }
  for (let i = 0; i < 228; i++) {
    const a = tau * rand(),
      r = 193 + 105 * rand(),
      x = r * cos(a),
      y = r * sin(a);
    const color = i % 3 ? gold : blue,
      s = i % 12 === 0 ? 6 : 1;
    glow(x, y, s * 3, color, 0.38);
    for (let d = -s; d <= s; d++) {
      const v = 0.9 * (1 - abs(d) / (s + 1));
      put(x + d, y, color, v);
      put(x, y + d, color, v);
    }
  }
}
// Accumulate a distance field so crossing strands stay fine even at dense intersections.
const span = 480,
  half = span / 2,
  ink = new Float32Array(span * span);
function stroke(x, y, d) {
  const i = (y + half) * span + x + half;
  ink[i] = min(ink[i], d);
}
function segment([x, y], [u, v], width = 1.5) {
  const dx = u - x,
    dy = v - y,
    len = dx * dx + dy * dy;
  for (let j = Math.floor(min(y, v)) - 7; j <= max(y, v) + 7; j++) {
    for (let i = Math.floor(min(x, u)) - 7; i <= max(x, u) + 7; i++) {
      const t = clamp(((i - x) * dx + (j - y) * dy) / len);
      stroke(i, j, hypot(i - x - t * dx, j - y - t * dy) - width / 2);
    }
  }
}
function wire() {
  for (let y = -half; y < half; y++)
    for (let x = -half; x < half; x++) {
      const d = ink[(y + half) * span + x + half];
      if (d > 6) continue;
      const c = mix(gold, light, 0.59 + 0.3 * cos(x / 38 - y / 47));
      put(x, y, gold, 0.34 * exp(-max(0, d) * 0.51));
      put(x, y, c, clamp(0.53 - d));
    }
}
function torus() {
  const R = 196;
  for (let y = -207; y <= 207; y++)
    for (let x = -207; x <= 207; x++) {
      const r = hypot(x, y);
      stroke(x, y, abs(r - R) - 1.6);
      for (let j = 0; j < 36; j++) {
        const a = (tau * j) / 36;
        stroke(x, y, abs(hypot(x - 0.5 * R * cos(a), y - 0.5 * R * sin(a)) - 0.5 * R) - 0.96);
      }
    }
  wire();
  glow(0, 0, 133, gold, 0.7);
  bead(0, 0, 27);
}
function lattice() {
  const join = (p, q, w) => segment(point(p), point(q), w);
  // Composite overlapping glow in a stable left-to-right order.
  const nodes = latticeNodes().sort(([x, y], [u, v]) => x - u || y - v);
  for (let i = 0; i < nodes.length; i++)
    for (let j = 0; j < i; j++) {
      const p = nodes[i],
        q = nodes[j],
        d = 3 * (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
      if (d === 4 || d === 12) join(p, q, d === 4 ? 1.9 : 1.55);
    }
  for (const s of [-1, 1]) {
    join([0, 8 * s], [0, 6 * s], 3.1);
    join([-2, 6 * s], [2, 6 * s], 2.65);
    join([-4, 4 * s], [4, 4 * s], 2.55);
    join([4 * s, 0], [4 * s, 0.01], 3);
    for (const k of [-1, 1]) {
      const corner = [2 * k, 6 * s],
        wing = [4 * k, 4 * s];
      join([0, 8 * s], [4 * k, 0], 2.8);
      join(corner, [2 * k, 4 * s], 2.5);
      join(corner, [k, 5 * s], 2.1);
      join(corner, [4 * k, 0], 2.7);
      join(corner, [0, 0], 1.6);
      join(wing, [0, -4 * s], 2.75);
      join(wing, [0, 0], 1.7);
      join([4 * k, 0], [3 * k, s], 2.4);
      join([4 * k, 0], [2 * k, 2 * s], 1.7);
    }
  }
  join([-4, 0], [4, 0], 2.5);
  wire();
  for (const p of nodes) bead(...point(p), p[0] === 0 && p[1] === 0 ? 9 : 5);
}

export function renderSymbols(out) {
  renderContact(out);
  for (const [name, draw] of [
    ["torus", torus],
    ["lattice", lattice],
  ]) {
    backdrop();
    ink.fill(32);
    draw();
    execFileSync(
      "magick",
      [
        "-size",
        W + "x" + H,
        "-depth",
        "8",
        "rgba:-",
        "-strip",
        "-define",
        "webp:lossless=true",
        out + name + ".webp",
      ],
      { input: field },
    );
  }
}

// Add narrow shafts of light and their softer halos before compressing the
// highlights. The overlapping beams burn white at the center of the medal.
function renderContact(out) {
  const size = 256;
  const pixels = Buffer.alloc(size * size * 3);
  const amber = [1, 0.7, 0.2],
    mint = [0.37, 1, 0.86];
  const rays = [];
  function beam(degrees, tint, power, width) {
    const a = (degrees * tau) / 360;
    rays.push({ u: cos(a), v: sin(a), tint, power, width });
  }
  for (const a of [23, 106, 204, 287]) {
    beam(a, amber, 4.4, 0.021);
    beam(a + 3, amber, 1.8, 0.005);
    beam(a - 5, amber, 0.68, 0.038);
  }
  for (const a of [2, 185]) beam(a, mint, 3.4, 0.022);
  for (const a of [61, 93, 141, 238, 266, 327]) beam(a, amber, 1.55, 0.01);
  for (const a of [44, 151, 196, 303, 338]) beam(a, mint, 0.95, 0.035);
  for (let i = 0; i < 37; i++) beam((i * 360) / 37 + 3 * sin(i * 7), amber, 0.29, 0.006);

  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = (2 * i + 1) / size - 1,
        y = (2 * j + 1) / size - 1;
      const r = hypot(x, y);
      const core = 7 * exp(-38 * r * r);
      const haze = 2.4 * exp(-2.35 * r);
      const color = [0.25 + haze, 0.24 + haze * 0.77, 0.34 + haze * 0.27];
      for (const { u, v, tint, power, width } of rays) {
        if (x * u + y * v <= 0) continue;
        const d = abs(x * v - y * u) / (0.004 + width * r);
        const energy = power * (exp(-d * d) + 0.35 * exp(-d / 7));
        for (let k = 0; k < 3; k++) color[k] += tint[k] * energy;
      }
      const falloff = exp(-1.05 * r * r);
      for (let k = 0; k < 3; k++) {
        pixels[(j * size + i) * 3 + k] = round(255 * (1 - exp(-core - color[k] * falloff)));
      }
    }
  execFileSync(
    "magick",
    [
      "-size",
      size + "x" + size,
      "-depth",
      "8",
      "rgb:-",
      "-strip",
      "-define",
      "webp:lossless=true",
      out + "contact.webp",
    ],
    { input: pixels },
  );
}
