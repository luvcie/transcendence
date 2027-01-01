import { MARATHON_BEYOND_METERS } from "@42tris/core";

export const route = [
  { start: 0, name: "Lantern Village", layers: ["valley", "village", "quay"] },
  { start: 90, name: "Firefly Forest", layers: ["canopy", "grove", "ferns"] },
  { start: 180, name: "Sunset Coast", layers: ["sunset", "clouds", "surf"] },
  { start: 280, name: "Twilight Bay", layers: ["twilight", "inlet", "headland"] },
  { start: 380, name: "Aurora Pass", layers: ["aurora", "peaks", "pines"] },
  { start: 490, name: "Dawn Ridge", layers: ["daybreak", "alpenglow", "treeline"] },
  { start: 600, name: "Arctic Drift", layers: ["sky", "range", "floes"] },
  { start: 720, name: "Glacial Caverns", layers: ["grotto", "cascades", "shards"] },
  { start: 840, name: "Crystal Summit", layers: ["veil", "spires", "facets"] },
  { start: 910, name: "Observatory", distant: true, fixedLayers: 1, layers: ["milkyway", "highlands", "dome"] },
  { start: 980, name: "Thin Air", distant: true, fixedLayers: 1, layers: ["first-light", "sky-ridge", "updraft"] },
  { start: 1050, name: "Above the Clouds", fixedLayers: 1, layers: ["sunrise", "billows", "cloudbank"] },
  { start: 1120, name: "Sunlit Delta", distant: true, fixedLayers: 2, layers: ["day-sky", "estuaries", "trade-winds"] },
  { start: 1190, name: "Edge of Space", distant: true, fixedLayers: 2, layers: ["airglow", "blue-limb", "jetstream"] },
  { start: 1260, name: "Stratosphere", distant: true, fixedLayers: 2, layers: ["zenith", "earth", "satellite"] },
  { start: 1350, name: "The Moon", distant: true, layers: ["lunar-sky", "moon", "regolith"] },
  { start: 1470, name: "Mars", distant: true, layers: ["eclipse", "mars", "debris"] },
  { start: 1570, name: "Jupiter", distant: true, layers: ["nebula", "jupiter", "galilean"] },
  { start: 1680, name: "Saturn", distant: true, layers: ["starlight", "saturn", "saturn-moons"] },
  { start: 1790, name: "Uranus", distant: true, layers: ["lagoon", "uranus", "uranus-moons"] },
  { start: 1890, name: "Neptune", distant: true, layers: ["deep-blue", "neptune", "triton"] },
  { start: 1990, name: "Interstellar Void", distant: true, layers: ["void-sky", "wanderer", "dust"] },
  { start: 2150, name: "The Signal", distant: true, lights: true, layers: ["veil-sky", "formation", "dust"] },
  { start: 2310, name: "Contact", distant: true, lights: true, layers: ["contact-sky", "vessel", "beacons"] },
  { start: MARATHON_BEYOND_METERS, name: "Beyond", distant: true, lights: true, layers: ["radiance", "torus", "lattice", "drift"] },
] as const;

export interface Landscape {
  readonly start: number;
  readonly name: string;
  // Keep the sun and its reflection or curved horizon aligned while closer layers glide.
  readonly fixedLayers?: number;
  readonly distant?: boolean;
  readonly lights?: boolean;
  readonly layers: readonly string[];
}

// Each ring starts at twelve o’clock and fills clockwise. The artwork and
// live lights share this grid so every B2B lands on the center of a bead.
export function latticeNodes() {
  const nodes = [[0, 0]];
  for (let ring = 1; ring <= 3; ring++) {
    let x = 0, y = -2 * ring;
    for (const [dx, dy] of [[1, 1], [0, 2], [-1, 1], [-1, -1], [0, -2], [1, -1]]) {
      for (let i = 0; i < ring; i++) {
        nodes.push([x, y]);
        x += dx;
        y += dy;
      }
    }
  }
  return nodes;
}

export const symbolCenter = { x: 1596, y: 288 };
export const latticeOffset = ([x, y]: number[]) => [x * 46, y * 25.55];

export function landscapeAt(meters: number): Landscape {
  for (let i = route.length - 1; i > 0; i--) {
    if (meters >= route[i].start) return route[i];
  }
  return route[0];
}
