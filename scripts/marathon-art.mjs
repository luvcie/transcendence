// Run `bun scripts/marathon-art.mjs` with ImageMagick 7 to regenerate the late
// journey, weather and preview. No generation runs during a build or game.
import { execFileSync } from "node:child_process";
import { renderSymbols } from "./marathon-symbols.mjs";
import { route } from "../packages/web/src/marathon-route.ts";
const out = "packages/web/public/marathon/";
const W = 1140,
  H = 360,
  tau = 2 * Math.PI;
const { floor, round, sin, cos, abs, sqrt, hypot, min, max, pow, exp } = Math;
let seed = 90210;
const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
const int = (a, b) => a + floor(rand() * (b - a + 1));
const pick = (a) => a[int(0, a.length - 1)];
const clamp = (n) => min(1, max(0, n));
const palette = {};
const color = (c) => (typeof c === "string" ? (palette[c] ??= c.match(/../g).map((x) => parseInt(x, 16))) : c);
function mix(a, b, t) {
  a = color(a);
  b = color(b);
  t = clamp(t);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
const pixels = Buffer.alloc(W * H * 4);
function put(x, y, c, a = 1) {
  x = round(x);
  y = round(y);
  if (y < 0 || y >= H || a <= 0) return;
  const i = (((x + W) % W) + y * W) * 4;
  c = color(c);
  if (a < 1) {
    const opacity = a + ((1 - a) * pixels[i + 3]) / 255;
    c = mix(pixels.subarray(i, i + 3), c, a / opacity);
    a = opacity;
  }
  pixels[i] = round(c[0]);
  pixels[i + 1] = round(c[1]);
  pixels[i + 2] = round(c[2]);
  pixels[i + 3] = round(clamp(a) * 255);
}
function box(x, y, w, h, c, a) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(x + i, y + j, c, a);
}
function line(x, y, u, v, c, a) {
  const n = max(1, abs(u - x), abs(v - y));
  for (let i = 0; i <= n; i++) put(x + ((u - x) * i) / n, y + ((v - y) * i) / n, c, a);
}
function poly(points, c, a) {
  const ys = points.map((p) => p[1]),
    last = min(H, Math.ceil(max(...ys)));
  for (let y = max(0, Math.ceil(min(...ys))); y < last; y++) {
    const xs = [];
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i],
        [x1, y1] = points[(i + 1) % points.length];
      if (y0 > y !== y1 > y) xs.push(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k < xs.length; k += 2) for (let x = Math.ceil(xs[k]); x < xs[k + 1]; x++) put(x, y, c, a);
  }
}
function oval(x, y, w, h, c, a) {
  for (let j = -h; j <= h; j++) {
    const q = round(w * sqrt(1 - (j * j) / (h * h)));
    box(x - q, y + j, 2 * q + 1, 1, c, a);
  }
}
function glow(x, y, r, c, a = 1) {
  for (let j = -r; j <= r; j++)
    for (let i = -r; i <= r; i++) {
      const d = 1 - hypot(i, j) / r;
      if (d > 0) put(x + i, y + j, c, d * d * a);
    }
}
function gradient(stops) {
  for (let k = 1; k < stops.length; k++) {
    const [y, c] = stops[k - 1],
      [end, d] = stops[k];
    for (let j = y; j < end; j++) box(0, j, W, 1, mix(c, d, (j - y) / (end - y)));
  }
}
function save(name, top = 0, scale = 2, width = W, height = H - top) {
  execFileSync(
    "magick",
    [
      "-size",
      W + "x" + H,
      "-depth",
      "8",
      "rgba:-",
      "-crop",
      width + "x" + height + "+0+" + top,
      "+repage",
      "-sample",
      scale * 100 + "%",
      "-strip",
      "-define",
      "webp:lossless=true",
      out + name + ".webp",
    ],
    { input: pixels },
  );
  pixels.fill(0);
}
// Smooth periodic noise, so mountains, clouds and nebulae meet at the seam.
const field = Array.from({ length: 65536 }, rand);
const smooth = (t) => t * t * (3 - 2 * t);
function noise(x, y, n) {
  const X = (x * n) / W,
    Y = (y * n) / W;
  const x0 = floor(X),
    y0 = floor(Y),
    dx = smooth(X - x0),
    dy = smooth(Y - y0);
  const at = (i, j) => field[((((i % n) + n) % n) + Math.imul(j, 713)) & 65535];
  return (
    (at(x0, y0) * (1 - dx) + at(x0 + 1, y0) * dx) * (1 - dy) +
    (at(x0, y0 + 1) * (1 - dx) + at(x0 + 1, y0 + 1) * dx) * dy
  );
}
function terrain(x, y, n) {
  return (
    0.47 * noise(x, y, n) +
    0.26 * noise(x, y, n * 2) +
    0.15 * noise(x, y, n * 4) +
    0.08 * noise(x, y, n * 8) +
    0.04 * noise(x, y, n * 16)
  );
}
function star(x, y, c, a = 1, s = 2) {
  glow(x, y, 3 * s, c, a * 0.42);
  for (let i = 1; i <= s; i++)
    for (let b of [-1, 1]) {
      put(x + b * i, y, c, a * (1 - i / (s + 1)));
      put(x, y + b * i, c, a * (1 - i / (s + 1)));
    }
  put(x, y, "fffcea", a);
}
function stars(n, bottom = H) {
  for (let k = 0; k < n; k++) {
    const x = int(0, W - 1),
      y = int(0, bottom),
      a = 0.26 + rand() * 0.7,
      c = pick(["a9cdff", "ffd6cc", "e4e6ff", "9cedff"]);
    if (k % 43 === 0) star(x, y, c, a, int(1, 3));
    else put(x, y, c, a);
  }
}
function ridge(base, amp, offset, dark, light, snow) {
  const height = (x) => base + amp * (1.9 * terrain(x, offset, 10) - 0.94);
  for (let x = 0; x < W; x++) {
    const y = round(height(x));
    for (let j = y; j < H; j++) {
      const d = j - y,
        u = x + (j - base) * 0.46 + 9 * noise(x, j, 51),
        v = offset + j * 0.73;
      const rock = terrain(u, v, 36),
        slope = (height(x - 5) - height(x + 5)) * 0.032;
      const t = round(clamp(0.1 + rock * 0.78 + slope * 0.5 - d * 0.003) * 5) / 5;
      const cap = clamp(((base - j) / amp) * 1.7 + 0.3 + (terrain(x + j * 0.4, v, 82) - 0.5) * 1.3);
      put(x, j, mix(mix(dark, light, t), snow, cap > 0.47 ? round(cap * 4) / 4 : 0));
    }
  }
}
function crystal(x, y, h, w, lean, cols) {
  const [ink, shade, mid, light, hi] = cols;
  const tip = [x + lean, y - h],
    l = [x + lean - w, y - h * 0.78],
    r = [x + lean + w * 0.75, y - h * 0.84],
    joint = [x + lean + w * 0.13, y - h * 0.7];
  poly([[x - w, y], l, tip, r, [x + w, y]], shade);
  poly([tip, l, joint], light);
  poly([tip, joint, r], hi);
  poly([l, joint, [x + w * 0.15, y], [x - w, y]], mid);
  poly([joint, r, [x + w, y], [x + w * 0.16, y]], ink);
  poly([l, [x - w, y], [x + w * 0.03, y]], shade);
  poly([joint, [x + w * 0.13, y], [x + w * 0.45, y - h * 0.34]], light, 0.65);
  poly([r, [x + w, y], [x + w * 0.4, y - h * 0.47]], mid, 0.77);
  line(...tip, ...l, hi);
  line(...l, ...joint, hi);
  line(...joint, ...r, light);
  line(...l, x - w, y, light);
  line(...joint, x + w * 0.15, y, light, 0.8);
  if (w > 7) star(...tip, hi, 0.96, 2);
}
const cyan = ["0b2960", "175898", "1f99ca", "6aeeff", "ddfffa"];
const violet = ["26205c", "53468d", "976dcc", "ffacc7", "fff2ed"];
function cavern() {
  gradient([
    [0, "020d32"],
    [93, "0f346b"],
    [194, "44afe1"],
    [244, "b2f6ec"],
    [265, "187cb0"],
    [360, "06112c"],
  ]);
  for (let x = 0; x < W; x++) {
    const y = round(34 + 230 * pow(terrain(x, 34, 11), 1.6) + 60 * noise(x, 0, 96));
    box(x, 0, 1, y, "0c4278");
    box(x, 0, 1, y * 0.8, "092652");
    if (x % 4 === 0) box(x, 0, 1, y, "0f5082", 0.37);
  }
  for (let i = 0; i < 150; i++) {
    const x = int(0, W),
      h = int(9, 115);
    crystal(x, 261, h, int(3, 14), int(-14, 14), ["195183", "23709e", "409fbe", "63cee3", "91fbff"]);
  }
  for (let x of [115, 355, 770, 1030]) {
    glow(x, 212, 80, "20dfff", 0.8);
    for (let i = -25; i < 25; i++) {
      const y = int(50, 102),
        f = rand();
      box(x + i, y, 1, 257 - y, "aafaff", 0.17 + f * 0.42);
      for (let j = 0; j < 8; j++) box(x + i, int(105, 238), 1, int(3, 23), "cfffff", f * 0.54);
    }
    glow(x, 252, 34, "a4fffb");
  }
  for (let i = 0; i < 4000; i++) {
    let x = int(0, W),
      y = int(260, H);
    box(x, y, int(1, 14), 1, pick(["62edfc", "1487b1", "033b68"]), rand() * 0.71);
  }
  save("grotto");
  for (let x = 0; x < W; x++) {
    const t = (x * tau) / W,
      d = pow(abs(cos(3 * t + 0.47)), 4),
      cap = round(23 + 115 * d + 43 * terrain(x, 60, 31) + 13 * noise(x, 20, 325));
    for (let j = 0; j < cap; j++) {
      const v = terrain(x + j * 0.26, j, 40) + (j / cap) * 0.33;
      put(x, j, mix("040d2b", "1673a8", floor(v * v * 5) / 5));
    }
    const y = round(272 - 235 * d * terrain(x, 0, 22) + 16 * noise(x, 0, 62));
    box(x, y, 1, max(0, 279 - y), "164975");
    box(x, y + 3, 1, max(0, 272 - y), "08224d");
  }
  for (let i = 0; i < 120; i++) {
    const x = int(0, W),
      h = round(int(24, 105) * (0.3 + pow(abs(cos((3 * x * tau) / W + 0.47)), 3)));
    crystal(x, int(273, 283), h, round(h * 0.15), int(-16, 16), cyan);
  }
  save("cascades");
  for (let x = 0; x < W; x++) {
    const y = round(353 - 46 * terrain(x, 195, 26) + int(-3, 3));
    box(x, y, 1, H - y, "061433");
    box(x, y, 1, 3, "164a72");
  }
  for (let x of [52, 210, 271, 469, 643, 886, 1028])
    for (let i = 0; i < 10; i++) {
      let h = int(32, 122);
      crystal(
        x + int(-36, 36),
        int(347, 385),
        h,
        int(6, 22),
        int(-50, 50),
        i % 4 ? cyan.map((c) => mix(c, "061433", 0.35)) : violet.map((c) => mix(c, "091a44", 0.35)),
      );
    }
  stars(130);
  save("shards");
}
function summit() {
  gradient([
    [0, "100e33"],
    [68, "392865"],
    [138, "985696"],
    [212, "ffabaf"],
    [274, "644da0"],
    [360, "161636"],
  ]);
  stars(1050, 182);
  for (let x = 0; x < W; x++) {
    const t = (tau * x) / W;
    for (let k = 0; k < 2; k++) {
      const y = round(96 + 26 * sin(4 * t + k) + 15 * sin(8 * t + k * 0.47) + 5 * cos(17 * t) + 20 * k);
      for (let i = -95; i < 13; i++)
        put(
          x,
          y + i,
          k ? "ff91db" : "54fdea",
          (0.42 + 0.19 * cos(t * 5) + 0.047 * cos(x * 1.87)) * pow(clamp((95 + i) / 95), 2) * clamp(1 - i / 13),
        );
    }
  }
  glow(778, 129, 90, "ffd8cd", 0.56);
  oval(778, 129, 28, 28, "fff1d2");
  ridge(232, 122, 81, "58356f", "c984bd", "ffdbdb");
  save("veil");
  ridge(247, 142, 402, "211947", "684688", "f4afcd");
  for (let x of [198, 367, 509, 715, 875, 978])
    for (let i = 0; i < 6; i++) crystal(x + int(-44, 44), 309, int(46, 156), int(9, 34), int(-32, 32), violet);
  ridge(300, 78, 710, "131836", "45356d", "bb96cf");
  save("spires", 108);
  ridge(341, 83, 320, "080e28", "2e2354", "9179af");
  for (let i = 0; i < 102; i++)
    crystal(int(0, W), int(361, 389), int(19, 80), int(3, 11), int(-27, 27), i % 4 ? violet : cyan);
  save("facets", 234);
}

function cloudBank(base, scale, phase, colors) {
  // A scalloped outline and quantized lighting give the cloud tops a pixel edge.
  const tops = Array(W).fill(base + 50);
  for (let i = 0; i < 190; i++) {
    const x = int(0, W - 1),
      w = int(8, 78) * scale,
      h = (0.3 + rand() * 0.65) * w;
    const y = base + scale * (32 * sin(((x * tau) / W) * 3 + phase) + 54 * noise(x, phase * 234, 11) - 20);
    for (let j = -floor(w); j <= w; j++) {
      const n = (x + j + W) % W;
      tops[n] = min(tops[n], y - h * sqrt(1 - (j * j) / (w * w)));
    }
  }
  for (let x = 0; x < W; x++) {
    const start = round(tops[x] + 8 * terrain(x, phase * 176, 75));
    for (let y = start; y < H; y++) {
      const v = terrain(x + noise(x, y, 37) * 23, y * 1.35 + phase * 102, 29);
      const d = (y - start) / scale;
      const t = clamp(0.17 + v * 0.85 + min(0.3, d / 170) - 0.6 * exp(-d / 11));
      const k = min(colors.length - 1, floor(colors.length * t));
      put(x, y, colors[k]);
    }
  }
}
// The same sky coordinates carry through each crossfade. The inner planets
// are painted into the sky so they also stay aligned when the player moves.
const sunX = 361;
function venus(brightness) {
  const x = sunX + 6, y = 63;
  glow(x, y, 24, "ff9959", 0.39 * brightness);
  glow(x, y, 11, "ffdd94", 0.78 * brightness);
  star(x, y, "fff6c9", brightness, 7);
  for (let i = -12; i <= 12; i++) put(x, y + i, "ffffea", brightness * (1 - abs(i) / 13) ** 2);
  oval(x, y, 2, 2, "fffff4", brightness);
}

function mercury() {
  const x = sunX - 17, y = 124;
  glow(x, y, 13, "ffc77f", 0.52);
  star(x, y, "daefff", 1, 4);
  for (let i = -7; i <= 7; i++) put(x + i, y, "fff5c8", (1 - abs(i) / 8) ** 2);
  oval(x, y, 1, 1, "f5fcff");
}

function heavens() {
  gradient([
    [0, "234587"],
    [68, "758fd1"],
    [140, "ffb688"],
    [188, "fff5ba"],
    [246, "fcaf83"],
    [360, "5c4876"],
  ]);
  glow(sunX, 143, 161, "ffcc72", 0.9);
  glow(sunX, 143, 76, "fff3bc");
  oval(sunX, 143, 30, 30, "ffffda");
  for (let i = 0; i < 570; i++) {
    const x = int(0, W),
      y = int(52, 205);
    box(x, y, int(4, 39), 1, "fff5d5", 0.12 + rand() * 0.32);
  }
  for (let x = 0; x < W; x++)
    for (let y = 119; y < 258; y++) {
      const n = terrain(x, y * 3, 12),
        t = (y - 110) * 0.003;
      if (n > 0.71 - t) put(x, y, n > 0.82 - t ? "c07392" : "ffb28e", 0.6);
    }
  venus(0.35);
  save("sunrise");
  cloudBank(207, 0.58, 1, ["ffffcd", "ffeaae", "ffce8f", "ffad7d", "e78e80", "c57685", "aa6d87"]);
  cloudBank(255, 0.92, 3, ["ffedb9", "ffce87", "ffbe84", "f89a83", "d97b81", "be6b81", "a56689", "93628b"]);
  glow(379, 210, 113, "fff0a5", 0.52);
  save("billows", 108);
  cloudBank(324, 1.43, 6, ["ffcca2", "ffae76", "f88969", "e07072", "b46580", "845885", "5d507b", "453e6c"]);
  save("cloudbank", 144);
}
function galaxy(p, base, bright, core, amplitude) {
  for (let x = 0; x < W; x++) {
    const curve = 169 + amplitude * sin((tau * x) / W + p) + 87 * (noise(x, 189 * p, 9) - 0.5);
    for (let y = 0; y < H; y++) {
      const v = terrain(x, y + p * 83, 11);
      const n = terrain(x + v * 74, y + v * 101, 29);
      const d = (y - curve + 68 * (n - 0.5)) / (75 + v * 111);
      const f = clamp((1.05 - abs(d)) * (0.44 + 1.3 * (n - 0.37)) + 0.61 * (v - 0.58));
      const t = round(f * 38) / 38;
      if (t > 0)
        put(x, y, t < 0.62 ? mix(base, bright, t / 0.62) : mix(bright, core, (t - 0.62) / 0.38), clamp(t * 2.7));
    }
  }
  stars(2150);
}
function observatory() {
  gradient([
    [0, "050820"],
    [190, "172e5c"],
    [268, "ca6886"],
    [310, "ffbc84"],
    [360, "37416a"],
  ]);
  galaxy(4.6, "1c2456", "665ca7", "d4cafa", 145);
  for (let [x, y] of [
    [320, 107],
    [759, 56],
    [809, 113],
    [636, 140],
  ]) {
    for (let j = 0; j < 90; j++) put(x + j, y - j * 0.42, "b3f9ff", 0.85 * (1 - j / 90));
    star(x, y, "a3f6ff");
  }
  venus(1);
  save("milkyway");
  ridge(270, 78, 130, "31275c", "79507b", "efb4a3");
  ridge(311, 65, 112, "181d3b", "453058", "b56a82");
  for (let i = 0; i < 1300; i++) {
    const x = int(0, W - 1),
      y = int(307, 360);
    if (terrain(x, 1, 18) < 0.48) put(x, y, pick(["ffa872", "fff4aa", "d0586d"]), 0.92);
  }
  save("highlands", 144);
  for (let x = 0; x < W; x++) {
    let y = round(287 + 25 * cos((x * tau * 4) / W + 1) + 65 * (terrain(x, 238, 17) - 0.53));
    box(x, y, 1, H - y, "0a1027");
    for (let j = y; j < H; j++) {
      const v = terrain(x + j * 0.33, j, 60);
      if (v > 0.51) put(x, j, v > 0.63 ? "21203b" : "151933");
    }
  }
  function tower(x, y, r) {
    box(x - r, y, r * 2, 64, "121830");
    for (let i = -r; i <= r; i++) {
      const h = round(sqrt(r * r - i * i));
      const u = i / r;
      box(x + i, y - h, 1, h, mix("202747", "b5c8ec", round((1 - u) * 3) / 6));
      box(x + i, y + 4, 1, 39, mix("161e39", "68769c", round((1 - u) * 3) / 6));
      if (i % 10 === 0) box(x + i, y - h, 1, h, "262949", 0.51);
      if (i % 8 === 0) box(x + i, y + 8, 1, 24, "172343", 0.47);
      if (i < 0) put(x + i, y - h, "fff0cc");
    }
    const a = round(0.3 * r);
    poly(
      [
        [x - a, y - 1],
        [x - 1.6 * a, y - r + 3],
        [x - 0.4 * a, y - r],
        [x + a * 0.4, y - 1],
      ],
      "070f24",
    );
    for (let j = 0; j < 8; j++) line(x - 4, y - 18 - j, x - r - 14, y - r - 15 - j, "121a33");
    line(x - 4, y - 26, x - r - 14, y - r - 23, "ffce94");
    box(x - r - 3, y - 2, 2 * r + 6, 5, "15213b");
    box(x - r - 2, y - 2, 2 * r, 1, "f7c693");
    for (let i = -r + 4; i < r - 4; i += 7) box(x + i, y + 15, 4, 6, i % 3 ? "ffd77b" : "534669");
    box(x - r - 4, y + 38, 2 * r + 8, 5, "14192e");
    box(x - 6, y + 44, 12, 16, "121224");
    glow(x - 22, y + 17, 19, "ff8f3c", 0.39);
  }
  for (const [x, y] of [
    [394, 256],
    [840, 231],
    [92, 223],
  ]) {
    for (let i = -1; i <= 1; i++) line(x + i * 15, y + 50, x, y - 50, "0b1027");
    for (let j = 0; j < 11; j++) box(x - 1 - j, y - 32 + j * 8, 3 + j * 2, 2, "0c1127");
    box(x, y - 60, 1, 68, "091128");
    star(x, y - 60, "ff5635", 0.89, 2);
    glow(x, y - 60, 8, "ff4120", 0.7);
  }
  tower(325, 231, 45);
  tower(772, 252, 31);
  tower(1053, 253, 38);
  for (let x = 0; x < W; x++) {
    const y = round(315 + 17 * cos((x * 5 * tau) / W) + 52 * (terrain(x, 389, 41) - 0.58));
    box(x, y, 1, H - y, "080d1d");
    box(x, y, 1, int(1, 3), "403049");
    if (x % 25 === 0) box(x, y - 9, 2, 12, "0b1027");
  }
  save("dome", 144);
}
function atmosphere() {
  gradient([
    [0, "01051a"],
    [163, "0c2553"],
    [222, "155989"],
    [300, "61b3d9"],
    [360, "102346"],
  ]);
  stars(1040, 196);
  glow(sunX, 155, 168, "ffbb76", 0.66);
  glow(sunX, 155, 77, "fff1bd");
  oval(sunX, 155, 14, 14, "fffbe7");
  for (let j = -2; j <= 2; j++) box(sunX - 94, 155 + j, 189, 1, "ffdc90", j ? 0.12 : 0.46);
  venus(0.76);
  mercury();
  save("zenith");
  for (let x = 0; x < W; x++) {
    const top = round(134 + 1040 - sqrt(1040 ** 2 - (x - W / 2) ** 2));
    for (let y = top - 46; y < H; y++) {
      const d = y - top;
      if (d < 0) {
        put(x, y, mix("97faff", "137cf5", -d / 16), pow(1 + d / 46, 3));
        continue;
      }
      const z = pow(d, 0.66) * 12;
      const n = terrain(x, z, 13),
        cloud = terrain(x + 21 * sin(z / 27), z * 1.55, 24);
      const p = clamp((W - x - 400) / 410 - 0.17 * sin((x * tau * 3) / W)) * clamp(x / 180);
      let c = mix("080f2b", "1767a6", p);
      if (n > 0.51) c = mix("111935", n > 0.59 ? "69754c" : "1c646d", p);
      if (cloud > 0.5) c = mix(c, mix("293665", "fff1d2", p), clamp((cloud - 0.49) * 6));
      if (n > 0.49 && n < 0.57 && rand() < 0.11 && p < 0.52) c = pick(["ffb655", "ffe8bc", "fa963a"]);
      put(x, y, mix(c, d < 4 ? "c3feff" : "4898d1", exp(-d / 33)));
    }
  }
  save("earth");
  // Solar arrays, service module, dish and navigation lights.
  function satellite(x, y, s) {
    function panel(u, v, w, h, c) {
      const xy = (i, j) => [x + (i * 0.92 - j * 0.39) * s, y + (i * 0.39 + j * 0.92) * s];
      poly([xy(u, v), xy(u + w, v), xy(u + w, v + h), xy(u, v + h)], c);
    }
    panel(-64, -1, 128, 3, "c8b195");
    for (let start of [-72, 18]) {
      panel(start, -12, 54, 24, "abbece");
      for (let j = 0; j < 4; j++)
        for (let i = 0; i < 8; i++)
          panel(start + 1 + i * 6.5, -11 + j * 5.7, 6, 5, pick(["183677", "244c91", "102854", "38629c"]));
    }
    panel(-12, -19, 24, 36, "233049");
    panel(-12, -19, 15, 36, "c0d0da");
    panel(-9, -17, 7, 33, "fcda93");
    panel(-13, 10, 26, 6, "49577e");
    panel(-6, -28, 3, 10, "e4e6f4");
    panel(-17, -31, 26, 5, "ffe7bd");
    star(x + 68 * s, y + 17 * s, "b3efff", 0.98, 3);
  }
  satellite(767, 112, 0.78);
  satellite(138, 161, 0.28);
  save("satellite");
}

function distantEarth(cx, cy, r) {
  const [ink, shade, base, lightSide, rim] = ["030b1f", "122f67", "2589bc", "99ebff", "d9fbff"];
  glow(cx, cy, round(1.46 * r), base, 0.62);
  for (let j = -r - 5; j <= r + 5; j++)
    for (let i = -r - 5; i <= r + 5; i++) {
      const u = i / r,
        v = j / r,
        d = hypot(u, v);
      if (d > 1) {
        if (d < 1 + 5 / r) put(cx + i, cy + j, rim, (1 - ((d - 1) * r) / 5) * 0.45 * clamp(0.65 + u - 0.5 * v));
        continue;
      }
      const z = sqrt(1 - d * d),
        lat = u * sin(0.31) + v * cos(0.31),
        lon = Math.atan2(u, z);
      const t = terrain(500 + lon * 87, cy + lat * 151, 25),
        n = terrain(cx + lon * 165, lat * 90, 40);
      let tex = t < 0.517 ? 0.15 + 0.3 * n : 0.45 + 0.4 * n;
      if (terrain(lon * 92 + 34 * sin(lat * 6), lat * 227, 28) > 0.61) tex = 0.91;
      const b = clamp(0.49 * z + 0.74 * u - 0.38 * v + 0.015);
      let c = tex > 0.5 ? mix(base, lightSide, (tex - 0.5) * 2) : mix(shade, base, tex * 2);
      c = mix(ink, c, pow(b, 0.67));
      const edge = pow(1 - z, 2.4) * clamp(0.5 + 0.7 * b);
      c = mix(c, rim, edge);
      put(cx + i, cy + j, c);
    }
}

// Orthographic projection. Paint the surface in longitude and latitude so
// features narrow at the limb. All five worlds share upper-left sunlight.
function globe(cx, cy, r, tilt, flattening, rim, surface, elevation = 0.13) {
  const a = cos(tilt), b = sin(tilt);
  glow(cx, cy, round(r * 1.53), rim, 0.46);
  for (let j = -r - 5; j <= r + 5; j++) for (let i = -r - 5; i <= r + 5; i++) {
    const x = i / r, y = j / r;
    const u = x * a + y * b, v = (y * a - x * b) / flattening;
    const d = hypot(u, v);
    const sun = -0.62 * x - 0.34 * y;
    if (d >= 1) {
      if (d < 1 + 4 / r) put(cx + i, cy + j, rim, (1 - (d - 1) * r / 4) ** 2 * clamp(sun + 0.1));
      continue;
    }
    const z = sqrt(1 - d * d);
    const lat = v * cos(elevation) - z * sin(elevation);
    const lon = Math.atan2(u, z * cos(elevation) + v * sin(elevation));
    const albedo = surface(lon, lat, u, v, z);
    const light = clamp(sun + 0.72 * z);
    let c = mix("080d25", albedo, 0.055 + 0.945 * pow(light, 0.67));
    c = mix(c, rim, pow(1 - z, 2.8) * (0.18 + clamp(0.13 + sun)));
    put(cx + i, cy + j, c);
  }
}

// The split between the A and B rings and the narrow outer F ring.
function ringSystem(cx, cy, r, tilt, opening, ice, front) {
  const a = cos(tilt), b = sin(tilt);
  const reach = Math.ceil(2.38 * r);
  for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
    const u = (i * a + j * b) / r, v = (j * a - i * b) / r;
    if ((v >= 0) !== front) continue;
    const d = hypot(u, v / opening);
    if (d < 1.23 || d > 2.36) continue;
    const grain = 0.5 + 0.24 * sin(38 * d) + 0.13 * sin(73 * d) + 0.09 * sin(113 * d);
    let opacity, c;
    if (ice) {
      const narrow = min(...[1.52, 1.61, 1.76, 1.86, 1.99].map(k => abs(k - d)));
      opacity = clamp(1 - narrow * 79) * (d > 1.95 ? 0.85 : 0.43);
      c = "b9eeee";
    } else {
      if ((d > 1.94 && d < 2.03) || (d > 2.28 && abs(d - 2.33) > 0.009)) continue;
      opacity = d < 1.51 ? 0.22 : d < 1.94 ? 0.96 : 0.72;
      c = mix("8a695e", "fff2ce", grain);
      if (abs(d - 2.21) < 0.012) opacity *= 0.32;
    }
    // Project the shadow of the globe onto the ring plane.
    const along = (i * 0.62 + j * 0.34) / r - 0.72 * v * sqrt(1 - opening ** 2) / opening;
    if (along > 0 && d * d - along * along < 1) c = mix(c, "0a1028", 0.85);
    if (opacity) put(cx + i, cy + j, c, opacity);
  }
}

function mars(lon, lat) {
  const x = lon * 162, y = lat * 198;
  const n = terrain(x, y, 23), fine = terrain(x, y, 122);
  const relief = 0.7 * n + 0.3 * fine;
  const shade = clamp((relief - 0.26) * 2.35);
  let c = shade < 0.5 ? mix("673133", "d96942", shade * 2) : mix("d96942", "ffbc7a", 2 * shade - 1);
  const basalt = terrain(x + 170, y + 320, 11) + 0.33 * (fine - 0.5);
  c = mix(c, "563939", 0.68 * clamp(9 * (basalt - 0.57)));
  // Valles Marineris, with smaller tributaries and sunlit walls.
  const valley = lat - 0.18 - 0.14 * lon - (n - 0.5) * 0.17 - 0.04 * (fine - 0.5);
  const width = clamp(1 - ((lon + 0.21) / 0.65) ** 2);
  if (width > 0) {
    const dist = min(abs(valley), abs(valley + 0.16 * (lon + 0.04)) * 1.9);
    c = mix(c, "ffca86", clamp((0.043 * width - dist) * 66));
    c = mix(c, "54202b", clamp((0.034 * width - dist) * 80));
  }
  if (abs(lat) > 0.936 + (n - 0.5) * 0.13 + (fine - 0.5) * 0.055) c = mix("d9a89a", "fffcea", 0.28 + fine);
  return c;
}

function jupiter(lon, lat) {
  const dx = (lon + 0.19) / 0.225, dy = (lat - 0.345) / 0.112;
  const d = hypot(dx, dy), angle = Math.atan2(dy, dx);
  // Deflect the belts around the Great Red Spot, then twist its interior.
  const y = lat - 0.19 * dy * exp(-0.74 * d * d);
  const n = terrain(lon * 93 + 13 * sin(y * 41), y * 431, 33);
  const belt = y + 0.043 * (n - 0.5) + 0.009 * sin(14 * lon + 43 * y);
  const bands = cos(belt * 16.4) * 0.28 + cos(belt * 36 + 0.3) * 0.1 + sin(belt * 101) * 0.08;
  const fine = terrain(lon * 124, belt * 960, 42);
  const t = clamp(0.55 + bands + (n - 0.5) * 0.48 + (fine - 0.5) * 0.5 - 0.31 * abs(lat));
  let c = t < 0.5 ? mix("843e2d", "dea16b", t * 2) : mix("dea16b", "fff5da", t * 2 - 1);
  if (d < 1.33) {
    const whorl = sin(14 * d - angle * 2 + n * 3 + fine * 2);
    const red = mix("a53224", "ff9054", 0.42 + 0.145 * whorl + 0.62 * (fine - 0.5));
    c = mix(c, mix(red, "fff4cb", (d + n * 0.17 - 0.9) * 4.7), clamp((1.33 - d) * 4));
  }
  return c;
}

function saturn(lon, lat, u, v, z) {
  const bands = 0.05 * sin(lat * 97) + 0.025 * sin(lat * 188) + 0.16 * cos(lat * 19);
  const t = clamp(0.89 - 0.81 * abs(lat) + bands + 0.19 * (terrain(lon * 79, lat * 545, 54) - 0.5));
  const c = t > 0.34 ? mix("d49757", "fff3c8", (t - 0.34) / 0.66) : mix("756659", "d49757", t / 0.34);
  const shadow = v - 0.27 * z + 0.13;
  return mix(c, "3c2431", 0.59 * clamp(1 - abs(shadow) * 15));
}

function neptune(lon, lat) {
  const wisp = terrain(60 * lon, lat * 900, 45);
  const n = terrain(98 * lon, lat * 390, 21);
  const d = hypot((lon + 0.32) / 0.196, (lat - 0.29) / 0.105);
  const t = 0.58 - 0.29 * lat + 0.11 * cos(14 * lat) + (n - 0.5) * 0.34 + 0.13 * (wisp - 0.5);
  let c = mix("162577", "51cafa", t);
  c = mix(c, "132d7e", clamp(1.13 - d) ** 0.7);
  const cloud = min(abs(lat - 0.43), abs(lat + 0.32), abs(lat - 0.155 + 0.03 * sin(lon * 8)));
  return mix(c, "e6feff", clamp((wisp + n - 1.05) * 2.7) * clamp(1.35 - cloud * 33));
}

function companion(x, y, r, low, high, squash = 1) {
  globe(x, y, r, 0.4, squash, high, (lon, lat) =>
    mix(low, high, 0.47 + 1.45 * (terrain(60 * lon, lat * 93 + y, 43) - 0.5)));
}

function solarSystem() {
  gradient([[0, "05091f"], [195, "25173e"], [360, "0b102c"]]);
  galaxy(4.4, "110d29", "4b3766", "ec986c", 134);
  save("starlight");
  gradient([[0, "010417"], [235, "0a1741"], [360, "05081d"]]);
  galaxy(0.5, "040827", "142a53", "4171a4", 155);
  star(359, 135, "ffdaaa", 1, 7);
  glow(359, 135, 32, "ffd897", 0.35);
  save("deep-blue");

  globe(798, 169, 104, -0.24, 1, "ffbb8e", mars, 0.26);
  companion(381, 135, 17, "473039", "e1b695", 0.78);
  companion(305, 96, 7, "785555", "ffe3ca", 0.86);
  save("mars");

  globe(365, 180, 145, 0.14, 0.935, "ffddac", jupiter, 0.03);
  save("jupiter");
  companion(749, 84, 14, "944328", "ffd86b");
  companion(784, 142, 19, "915c4c", "ffedbf");
  companion(811, 211, 26, "544549", "ddd5bf");
  companion(838, 283, 21, "37344a", "a79688");
  save("galilean");

  ringSystem(798, 171, 79, -0.47, 0.28, false, false);
  globe(798, 171, 79, -0.47, 0.905, "ffdf9c", saturn, 0.28);
  ringSystem(798, 171, 79, -0.47, 0.28, false, true);
  save("saturn");
  companion(349, 113, 32, "904627", "ffcf75");
  companion(409, 172, 10, "6e91b0", "edffff");
  save("saturn-moons");

  ringSystem(365, 175, 83, 1.33, 0.27, true, false);
  globe(365, 175, 83, 1.33, 0.98, "abffff", (lon, lat) =>
    mix("36a7ae", "ccfff9", 0.52 + lat * 0.25 + 0.031 * sin(lat * 47) + 0.09 * terrain(lon * 90, lat * 580, 24)), 0.27);
  ringSystem(365, 175, 83, 1.33, 0.27, true, true);
  save("uranus");
  companion(783, 131, 18, "4d535e", "e1ded6");
  companion(826, 234, 24, "4b4851", "cabeb2");
  save("uranus-moons");

  globe(798, 177, 108, -0.25, 0.98, "93ddff", neptune);
  save("neptune");
  companion(381, 227, 33, "776381", "ffe1c9");
  save("triton");
}

function space() {
  const skies = [
    ["nebula", 1.3, "0c0a27", "322363", "ae477a", "ffc480"],
    ["lagoon", 3.9, "040f24", "103054", "176c87", "9df7fa"],
    ["eclipse", 5.2, "160c26", "491846", "d84b53", "ffdd93"],
  ];
  for (const [name, p, ink, low, mid, high] of skies) {
    gradient([
      [0, ink],
      [230, low],
      [360, ink],
    ]);
    galaxy(p, ink, mid, high, 107);
    for (let i = 0; i < 32; i++) star(int(0, W), int(18, 338), high, rand() * 0.5 + 0.42, int(2, 5));
    save(name);
  }
  stars(148);
  for (let i = 0; i < 56; i++) {
    const x = int(0, W),
      y = int(0, H),
      r = int(2, 6);
    glow(x, y, r, "f8bc6f", 0.57);
    put(x, y, "fdebd2", 0.7);
  }
  save("dust");
  for (let i = 0; i < 175; i++) {
    const x = int(0, W),
      y = round(300 + 40 * sin((x * tau * 2) / W) + int(-35, 35)),
      r = round(1 + rand() ** 3 * 16);
    const pts = Array.from({ length: 7 }, (_, i) => [
      x + r * cos((tau * i) / 7) * (0.6 + rand() * 0.6),
      y + r * sin((tau * i) / 7) * (0.6 + rand() * 0.6),
    ]);
    poly(pts, "14122d");
    poly([pts[3], pts[4], pts[5], pts[6], [x, y]], "514266");
    line(...pts[4], ...pts[5], "ce8d95");
  }
  save("debris", 198);
}
function moon() {
  gradient([[0, "010416"], [210, "0b1936"], [360, "415780"]]);
  galaxy(2.3, "0a1230", "273961", "94addb", 172);
  distantEarth(797, 119, 26);
  save("lunar-sky");

  // Cut bowls with raised rims into a height map, then light their slopes on the sphere.
  const r = 113, cx = 373, cy = 163, side = 2 * r + 5;
  const relief = new Float32Array(side ** 2);
  const index = (x, y) => (y + r + 2) * side + x + r + 2;
  for (let k = 0; k < 800; k++) {
    const x = int(-r, r), y = int(-r, r), radius = 1 + 11 * rand() ** 14;
    if (hypot(x, y) + radius * 1.3 > r) continue;
    for (let j = -round(radius * 1.3); j <= radius * 1.3; j++)
      for (let i = -round(radius * 1.3); i <= radius * 1.3; i++) {
        const d = hypot(i, j) / radius;
        relief[index(x + i, y + j)] += radius * (0.13 * exp(-((d - 0.94) ** 2) * 55) - 0.3 * clamp(1 - d * d));
      }
  }
  glow(cx, cy, 165, "96cfff", 0.48);
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const x = i / r, y = j / r, z2 = 1 - x * x - y * y;
    if (z2 < 0) continue;
    const z = sqrt(z2), u = Math.atan2(x, z) * 92, v = 410 + 136 * y;
    const k = index(i, j);
    const slope = relief[k - 1] - relief[k + 1] + (relief[k + side] - relief[k - side]) * 0.45;
    const sun = clamp(0.65 * x - 0.38 * y + 0.52 * z + slope * 0.32);
    const maria = smooth(clamp(12 * (terrain(u, v, 23) - 0.43)));
    const rock = 0.48 + 0.52 * maria + 0.6 * (terrain(u, v, 154) - 0.5);
    const t = round(clamp(rock * (0.1 + 1.22 * sun)) * 18) / 18;
    const c = t < 0.58 ? mix("080f24", "8998ad", t / 0.58) : mix("8998ad", "fff5de", (t - 0.58) / 0.42);
    put(cx + i, cy + j, mix(c, "bddeff", pow(1 - z, 5) * 0.38));
  }
  save("moon");
  ridge(318, 81, 490, "101429", "8595b0", "fff6da");
  ridge(347, 60, 911, "040718", "343e5a", "97aace");
  save("regolith");
}

function orb(x, y, r, tint = "ffb452") {
  glow(x, y, 11 * r, tint, 0.46);
  glow(x, y, 5 * r, tint, 0.82);
  glow(x, y, 2 * r, "fff4c4");
  for (let i = -9 * r; i <= 9 * r; i++) put(x + i, y, "fff4cc", 0.5 * (1 - abs(i) / (9 * r)) ** 3);
  oval(x, y, r, r, "fffdeb");
  if (r > 4) oval(x, y, r - 2, r - 2, "ffffff");
}

function encounter() {
  gradient([[0, "01020a"], [210, "05091b"], [360, "100d21"]]);
  stars(1430);
  glow(390, 166, 204, "293d72", 0.32);
  save("void-sky");
  orb(793, 151, 3);
  save("wanderer");

  gradient([[0, "02081b"], [210, "0a2046"], [360, "100d25"]]);
  galaxy(1.7, "0c1130", "205378", "77e2ce", 142);
  save("veil-sky");
  for (const [x, y, s] of [[370, 154, 1], [829, 223, 0.54], [96, 238, 0.26]]) {
    for (let j = 0; j < 3; j++) {
      const t = tau * j / 3 - 1.36;
      const u = round(x + cos(t) * 70 * s), v = round(y + sin(t) * 64 * s);
      orb(u, v, round(6 * s), "68eaff");
      orb(round((u + x) / 2), round((v + y) / 2), max(1, round(2 * s)));
    }
    orb(x, y, round(8 * s));
  }
  save("formation");

  gradient([[0, "0b0720"], [187, "462960"], [288, "d78566"], [360, "220e32"]]);
  galaxy(4.5, "281544", "9c5484", "ffca86", 120);
  glow(354, 188, 182, "ff8b38", 0.78);
  save("contact-sky");

  // An enormous curved hull passing overhead, its scale given away by tiny windows.
  for (let x = 0; x < W; x++) {
    const u = (x - 720) / 417;
    if (abs(u) > 1) continue;
    const edge = round(18 + 123 * sqrt(1 - u * u) - u * 48);
    const band = int(0, 6);
    for (let y = 0; y <= edge; y++) {
      const d = edge - y, groove = (d + round(21 * u * u)) % 24;
      const c = mix("07061b", "50315c", 0.65 * exp(-d / 14) + 0.022 * band + (groove < 2 ? 0.15 : 0));
      put(x, y, c);
      if (groove === 4 && rand() < 0.19) put(x, y, pick(["ffe7a4", "97edff", "f7a16e"]), 0.8);
    }
    put(x, edge, "ffc580");
    if (x % 41 === 0) star(x, edge, "ff9947", 0.86, 2);
  }
  for (const [x, r] of [[810, 15], [706, 6], [913, 6]]) {
    const u = (x - 720) / 417;
    const y = round(18 + 123 * sqrt(1 - u * u) - u * 48);
    for (let j = 0; j < 214; j++) {
      const w = r + j * 0.42;
      for (let i = -floor(w); i <= w; i++)
        put(x + i, y + j, "ffdf92", (1 - abs(i) / w) * (1 - j / 214) * 0.49);
    }
    orb(x, y, r);
  }
  save("vessel");
  for (const [x, y, r] of [[366, 182, 20], [299, 227, 7], [437, 202, 9], [390, 254, 4], [262, 155, 3], [790, 234, 5]])
    orb(x, y, r, r === 9 ? "7bffff" : "ffab48");
  save("beacons");
}

function beyond() {
  gradient([[0, "101138"], [113, "255474"], [206, "7ec5b9"], [275, "ffda99"], [360, "a64a75"]]);
  galaxy(3.2, "222554", "745099", "ffc299", 178);
  for (let x = 0; x < W; x++) {
    const y = round(164 + 40 * sin(x * tau * 3 / W) + 45 * (terrain(x, 141, 9) - 0.5));
    const a = 0.15 + 0.44 * noise(x, 15, 103);
    for (let j = -154; j <= 14; j++)
      put(x, y + j, mix("bb89ff", "8fffe4", (154 + j) / 168), a * (j <= 0 ? (1 + j / 154) ** 2 : 1 - j / 14));
  }
  save("radiance");
  cloudBank(307, 0.92, 3, ["fff4bd", "ffd2ac", "f9a2a3", "c97e9f", "9762a0", "59528d", "363672"]);
  save("drift");
}

// Look back at the observatory from above the last peaks. The same dome,
// antenna and lit windows now occupy a few pixels on a much longer ridge.
function thinAir() {
  gradient([
    [0, "10143d"],
    [72, "343b81"],
    [127, "a06da6"],
    [174, "ff9991"],
    [204, "ffe5ac"],
    [360, "554e8c"],
  ]);
  stars(690, 130);
  for (let x = 0; x < W; x++) {
    for (let y = 55; y < 184; y++) {
      const t = terrain(x, y * 6 + 137, 8);
      if (t > 0.54) put(x, y, mix("9063a8", "ffb59a", y / 175), round((t - 0.54) * 12) / 6);
    }
  }
  glow(sunX, 172, 162, "ffb36b", 0.73);
  glow(sunX, 172, 75, "ffefa8", 0.86);
  oval(sunX, 172, 20, 20, "fffada");
  ridge(198, 53, 222, "99588c", "df8192", "ffe1ba");
  ridge(211, 82, 94, "464278", "905885", "ffb9aa");
  cloudBank(232, 0.37, 4, ["fff3c1", "ffc092", "eb928f", "c97991", "996a9a"]);
  glow(sunX, 183, 94, "ffca8a", 0.64);
  venus(0.86);
  save("first-light");

  // A low saddle separates the two groups of buildings.
  const hill = (x) =>
    302 -
    80 * exp(-(((x - 354) / 100) ** 2)) -
    74 * exp(-(((x - 800) / 113) ** 2)) -
    30 * cos((tau * x * 3) / W) +
    35 * (terrain(x, 778, 23) - 0.5);
  for (let x = 0; x < W; x++) {
    const top = round(hill(x));
    for (let y = top; y < H; y++) {
      const d = y - top,
        rock = terrain(x + y * 0.41, y * 0.77, 47);
      const sun = clamp(0.45 + (hill(x - 4) - hill(x + 4)) * 0.05 + rock * 0.69 - d / 65);
      const c = mix("292853", "8b6092", round(sun * 5) / 5);
      put(x, y, rock > 0.46 + d / 100 ? mix("9083cb", "ffd7b5", sun) : c);
    }
  }
  for (const [x, r] of [
    [342, 13],
    [365, 7],
    [820, 7],
  ]) {
    const y = round(hill(x)) - floor(r * 0.72);
    box(x - r, y, r * 2, r * 2, "272447");
    oval(x, y, r, r, "8985be");
    oval(x - 2, y, r - 2, r, "53568c");
    box(x - r - 1, y, 2 * r + 3, r * 2, "292b59");
    line(x - r - 1, y, x + r + 1, y, "ffb882");
    line(x - 1, y - 2, x - r - 5, y - r - 6, "25274d");
    line(x, y - 2, x - r - 4, y - r - 6, "25274d");
    for (let i = 2 - r; i < r; i += 4) box(x + i, y + 4, 2, 2, "ffdc8a");
    glow(x, y + 5, 9, "ff9d67", 0.46);
  }
  for (const x of [387, 794]) {
    const y = round(hill(x));
    line(x - 3, y + 4, x, y - 29, "40335b");
    line(x + 3, y + 4, x, y - 29, "302849");
    star(x, y - 29, "ff664d", 1, 2);
  }
  for (let i = 0; i < 560; i++) {
    const x = int(0, W - 1),
      y = round(hill(x) + int(5, 36));
    if (noise(x, y, 29) > 0.51) put(x, y, pick(["ffa572", "ffcd84", "fff2c6"]), 0.87);
  }
  for (const [x, y, s] of [
    [735, 138, 7],
    [757, 129, 5],
    [771, 128, 3],
    [722, 152, 4],
    [805, 117, 2],
  ]) {
    line(x - s, y - 2, x - 2, y - 2, "412d55");
    line(x - 2, y - 2, x, y, "412d55");
    line(x, y, x + s, y - 4, "412d55");
  }
  save("sky-ridge", 108);
  cloudBank(300, 0.69, 2, ["ffd6aa", "e999a4", "c6819c", "946893", "6b598e", "544e83"]);
  cloudBank(355, 0.91, 4, ["ffb193", "e68b94", "b47097", "795894", "544681", "303669"]);
  save("updraft", 144);
}

// The two aerial views share a coastline. At the second altitude it occupies
// a much smaller part of the frame and the atmosphere forms a shallow arc.
function aerial(high) {
  const horizon = (x) => (high ? 152 + 3600 - sqrt(3600 ** 2 - (x - W / 2) ** 2) : 136);
  const sunY = high ? 152 : 103;
  gradient(
    high
      ? [
          [0, "03091f"],
          [77, "0b1c48"],
          [140, "185285"],
          [220, "ebaf90"],
          [360, "19447a"],
        ]
      : [
          [0, "153977"],
          [63, "568dcc"],
          [110, "ffb69e"],
          [141, "ffe7bb"],
          [360, "574d91"],
        ],
  );
  if (high) stars(820, 140);
  for (let x = 0; x < W; x++) {
    const edge = round(horizon(x));
    for (let y = edge - 74; y < edge; y++) {
      const d = edge - y;
      if (high) put(x, y, mix("ffdfaa", "51cfff", d / 25), exp(-d / 28) * smooth(1 - d / 74));
      else {
        const n = terrain(x, y * 10, 8);
        if (n > 0.54) put(x, y, "fff6b8", clamp((n - 0.54) * 1.8) * smooth(1 - d / 74));
      }
    }
  }
  glow(sunX, sunY, 146, "ff865c", 0.7);
  glow(sunX, sunY, 69, "ffcd7a", 0.87);
  glow(sunX, sunY, 38, "ffedb9");
  oval(sunX, sunY, high ? 10 : 21, high ? 10 : 21, "fffde0");
  if (high) {
    for (let k = -75; k <= 75; k++) put(sunX + k, sunY, "fff7d1", 1 - abs(k) / 75);
    venus(0.92);
    mercury();
  }
  save(high ? "airglow" : "day-sky");

  // Sample the land more densely near the horizon. Relief, surf, towns
  // and sunlight on open water all use the same height field.
  const relief = (x, y) => terrain(x + 55 * sin(y / 76), y, 10) + 0.14 * (terrain(x, y, 68) - 0.5);
  for (let x = 0; x < W; x++) {
    const edge = round(horizon(x));
    for (let y = edge; y < H; y++) {
      const d = y - edge,
        mapX = high ? 2 * x - 360 + 65 * sin((tau * x) / W) : x;
      const mapY = high ? 600 + 590 * Math.log1p(d / 37) : 840 + 247 * Math.log1p(d / 37);
      const altitude = relief(mapX, mapY);
      const daylight = high ? clamp((W - x - 315) / 500) : 0.83;
      const glint = exp(-(((x - sunX) / (12 + d * 0.44)) ** 2));
      let c;
      if (altitude > 0.505) {
        const slope = relief(mapX - 3, mapY - 3) - altitude;
        const shade = round(6 * clamp(0.3 + 5 * slope + (altitude - 0.51))) / 6;
        c = mix("132049", mix("253967", "598779", shade), daylight);
        if (altitude > 0.685) c = mix(c, "eddbd7", clamp((altitude - 0.685) * 7) * shade);
        if (altitude < 0.55 && noise(mapX, mapY, 25) > 0.45 && rand() < (high ? 0.23 : 0.32))
          c = pick(["ffb86d", "ffe7a4", "ff9156"]);
      } else {
        c = mix("0e1e4d", mix("143e8a", "2eb9cb", clamp(1 + (altitude - 0.505) * 9)), daylight);
        if (altitude > 0.499) c = mix(c, "8ce7da", daylight * 0.63);
        const ripple = noise(x, y * 17, 30);
        c = mix(c, "ffe4a0", glint * (0.48 + ripple * 0.72) * (high ? 0.5 : 1));
      }
      const haze = high ? mix("478ed6", "ffc7a6", glint) : "ffc1af";
      put(x, y, mix(c, haze, 0.07 + 0.91 * exp(-d / (high ? 29 : 61))));
    }
    if (high) for (let j = -13; j <= 6; j++) put(x, edge + j, "abfaff", 0.83 * exp(-abs(j) / 3.2));
  }
  save(high ? "blue-limb" : "estuaries");

  // Clouds lie on a second plane above the terrain and cast cool shadows.
  for (let x = 0; x < W; x++) {
    const edge = round(horizon(x));
    for (let y = edge + 1; y < H; y++) {
      const d = y - edge,
        z = Math.log1p(d / 37) * (high ? 675 : 307);
      const u = x + 27 * sin(z / 48) + 25 * noise(x, z, 46);
      const n = high ? 25 : 14;
      const v = terrain(u, z, n) + 0.18 * (noise(x, z, 7) - 0.5);
      if (v < 0.54) continue;
      const sun = terrain(u - 4, z - 6, n);
      const light = round(5 * clamp(0.44 + 3.1 * (v - sun) + (v - 0.55) * 1.6)) / 5;
      const c = high ? mix("4e6695", "e1f4ff", light) : mix("9669a2", "fff7de", light);
      const opacity = clamp((v - 0.54) * 26) * clamp(d / 30);
      put(x + 4, y + (high ? 3 : 8), "0b2154", opacity * 0.4);
      put(x, y, c, opacity * 0.93);
    }
  }
  save(high ? "jetstream" : "trade-winds");
}

function weather() {
  for (let i = 0; i < 83; i++) {
    const x = int(0, 197),
      y = int(0, 197),
      s = i % 8 ? 1 : 2;
    box(x, y, s, s, "f0fbff", 0.45 + rand() * 0.53);
    if (i % 8 === 0) glow(x, y, 3, "d0f9ff", 0.39);
  }
  save("snow", 0, 2, 200, 200);
  // Long fine fern-like ice crystals growing in from the four edges.
  function branch(x, y, angle, n, d) {
    const dx = cos(angle),
      dy = sin(angle);
    for (let i = 0; i < n; i++) {
      const u = x + i * dx,
        v = y + i * dy;
      put(u, v, "c6f5ff", 0.25 + 0.46 * (1 - i / n));
      if (d && i % 5 === 1)
        for (let s of [-1, 1]) branch(u, v, angle + s * 0.94, round((n - i) * (0.17 + 0.16 * rand())), d - 1);
    }
  }
  for (let i = 0; i < 1700; i++) {
    const x = int(0, W - 1),
      y = int(0, H - 1),
      s = pick([-1, 1]);
    if (i % 2) branch(x, s === 1 ? 0 : H - 1, s * 1.57 + rand() * 1.7 - 0.85, int(6, 42), 2);
    else branch(s === 1 ? 0 : W - 1, y, s === 1 ? rand() * 1.6 - 0.8 : Math.PI + rand() * 1.6 - 0.8, int(8, 83), 2);
  }
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = round(pixels[i] * 0.7);
  save("frost", 0, 1);
}
// Render the preview at the layers' native vertical offsets. Other plates
// are either full height or cropped from the bottom of the 720 px canvas.
function preview() {
  const offset = { clouds: 0, inlet: 252, range: 96 };
  const frames = route.map(({ layers: [sky, ...layers] }) => {
    const args = [out + sky + ".webp"];
    for (const layer of layers) {
      const top = offset[layer];
      args.push(
        "-gravity",
        top === undefined ? "south" : "north",
        // The game anchors each symbol to its own side of the board.
        ...(layer === "torus" ? ["(", out + layer + ".webp", "-roll", "-912+0", ")"] : [out + layer + ".webp"]),
        "-geometry",
        "+0+" + (top ?? 0),
        "-composite",
      );
    }
    return execFileSync("magick", [...args, "-resize", "570x180!", "-depth", "8", "miff:-"]);
  });
  execFileSync("magick", ["miff:-", "-append", "-strip", "-quality", "83", out + "journey.webp"], {
    input: Buffer.concat(frames),
  });
}

const spaceSeed = seed;
cavern();
summit();
heavens();
observatory();
atmosphere();
seed = spaceSeed;
space();
weather();
moon();
encounter();
beyond();
renderSymbols(out);
seed = 4255;
thinAir();
aerial(false);
aerial(true);
seed = 4277;
solarSystem();
preview();
