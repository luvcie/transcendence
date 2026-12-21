import { WEAPONS } from "@42tris/tetraim";
import iGun from "../../../tetraim/guns/I-Gun.glb?url";
import jjGun from "../../../tetraim/guns/JJ-Gun.glb?url";
import jGun from "../../../tetraim/guns/J_Gun.glb?url";
import sGun from "../../../tetraim/guns/S-Gun.glb?url";
import squareGun from "../../../tetraim/guns/Square-Gun.glb?url";
import tGun from "../../../tetraim/guns/T-Gun.glb?url";

const URLS: Record<string, string> = {
  "J_Gun.glb": jGun, "T-Gun.glb": tGun, "JJ-Gun.glb": jjGun,
  "S-Gun.glb": sGun, "Square-Gun.glb": squareGun, "I-Gun.glb": iGun,
};

/**
 * A gun model as one merged, vertex-coloured mesh, in "cube" units (each
 * tetromino cube is 1): the barrel points along +z, the barrel's back end is
 * at the origin, and `muzzle` is the tip of the barrel.
 */
export interface GunModel {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  muzzle: [number, number, number];
}

type Mat4 = Float64Array;

function identity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** Column-major a × b, as glTF stores matrices. */
function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += a[k * 4 + r]! * b[c * 4 + k]!;
    out[c * 4 + r] = sum;
  }
  return out;
}

interface GltfNode {
  mesh?: number; children?: number[]; matrix?: number[];
  translation?: number[]; rotation?: number[]; scale?: number[];
}
interface GltfAccessor { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }
interface Gltf {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: GltfNode[];
  meshes: { primitives: { attributes: Record<string, number>; indices?: number; material?: number }[] }[];
  accessors: GltfAccessor[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
}

function localMatrix(node: GltfNode): Mat4 {
  if (node.matrix) return Float64Array.from(node.matrix);
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (y! * y! + z! * z!)) * sx!; m[1] = 2 * (x! * y! + z! * w!) * sx!; m[2] = 2 * (x! * z! - y! * w!) * sx!;
  m[4] = 2 * (x! * y! - z! * w!) * sy!; m[5] = (1 - 2 * (x! * x! + z! * z!)) * sy!; m[6] = 2 * (y! * z! + x! * w!) * sy!;
  m[8] = 2 * (x! * z! + y! * w!) * sz!; m[9] = 2 * (y! * z! - x! * w!) * sz!; m[10] = (1 - 2 * (x! * x! + y! * y!)) * sz!;
  m[12] = tx!; m[13] = ty!; m[14] = tz!; m[15] = 1;
  return m;
}

/** Linear glTF colour to the sRGB the arena shader works in. */
const toSrgb = (c: number) => Math.min(1, Math.max(0, c)) ** (1 / 2.2);

/** Reads a binary glTF made of coloured meshes (no textures) into one GunModel. */
export function parseGun(glb: ArrayBuffer): GunModel {
  const view = new DataView(glb);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("Not a GLB file");
  const jsonLength = view.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength))) as Gltf;
  const binStart = 20 + jsonLength + 8;

  const read = (index: number): { data: Float32Array | Uint32Array; size: number } => {
    const a = gltf.accessors[index]!;
    const bv = gltf.bufferViews[a.bufferView]!;
    const size = a.type === "VEC3" ? 3 : a.type === "VEC4" ? 4 : a.type === "VEC2" ? 2 : 1;
    const start = binStart + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const bytes = a.componentType === 5126 || a.componentType === 5125 ? 4 : a.componentType === 5123 ? 2 : 1;
    const stride = bv.byteStride ?? size * bytes;
    const out = a.componentType === 5126 ? new Float32Array(a.count * size) : new Uint32Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let j = 0; j < size; j++) {
      const at = start + i * stride + j * bytes;
      out[i * size + j] = a.componentType === 5126 ? view.getFloat32(at, true)
        : a.componentType === 5125 ? view.getUint32(at, true)
        : a.componentType === 5123 ? view.getUint16(at, true) : view.getUint8(at);
    }
    return { data: out, size };
  };

  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
  /** World-space origin of every mesh node: one per cube. */
  const cubes: [number, number, number][] = [];

  const visit = (index: number, parent: Mat4) => {
    const node = gltf.nodes[index]!;
    const m = multiply(parent, localMatrix(node));
    if (node.mesh !== undefined) {
      cubes.push([m[12]!, m[13]!, m[14]!]);
      for (const prim of gltf.meshes[node.mesh]!.primitives) {
        const pos = read(prim.attributes.POSITION!).data;
        const nor = prim.attributes.NORMAL === undefined ? undefined : read(prim.attributes.NORMAL).data;
        const base = gltf.materials?.[prim.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
        const first = positions.length / 3;
        for (let i = 0; i < pos.length; i += 3) {
          const x = pos[i]!, y = pos[i + 1]!, z = pos[i + 2]!;
          positions.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
          if (nor) {
            const a = nor[i]!, b = nor[i + 1]!, c = nor[i + 2]!;
            const nx = m[0]! * a + m[4]! * b + m[8]! * c, ny = m[1]! * a + m[5]! * b + m[9]! * c, nz = m[2]! * a + m[6]! * b + m[10]! * c;
            const l = Math.hypot(nx, ny, nz) || 1;
            normals.push(nx / l, ny / l, nz / l);
          } else normals.push(0, 1, 0);
          colors.push(toSrgb(base[0]!), toSrgb(base[1]!), toSrgb(base[2]!), 1);
        }
        const idx = prim.indices === undefined ? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i) : read(prim.indices).data;
        for (let i = 0; i < idx.length; i++) indices.push(first + idx[i]!);
      }
    }
    for (const child of node.children ?? []) visit(child, m);
  };
  for (const root of gltf.scenes[gltf.scene ?? 0]!.nodes) visit(root, identity());
  if (cubes.length === 0) throw new Error("GLB has no meshes");

  // glTF is right-handed with the barrel along +x. Babylon is left-handed and
  // our guns point along +z: (x, y, z) → (z, y, x) mirrors and turns in one go.
  const tip = Math.max(...cubes.map(c => c[0]));
  const back = Math.min(...cubes.map(c => c[0]));
  const atTip = cubes.filter(c => c[0] > tip - 0.01);
  const muzzleY = atTip.reduce((s, c) => s + c[1], 0) / atTip.length;
  const muzzleZ = atTip.reduce((s, c) => s + c[2], 0) / atTip.length;
  const place = (out: Float32Array, src: number[], origin: [number, number, number]) => {
    for (let i = 0; i < src.length; i += 3) {
      out[i] = src[i + 2]! - origin[2];
      out[i + 1] = src[i + 1]! - origin[1];
      out[i + 2] = src[i]! - origin[0];
    }
  };
  const origin: [number, number, number] = [back - 0.5, muzzleY, muzzleZ];
  const outPositions = new Float32Array(positions.length);
  const outNormals = new Float32Array(normals.length);
  place(outPositions, positions, origin);
  place(outNormals, normals, [0, 0, 0]);
  // The mirror also turns glTF's counter-clockwise front faces into the
  // clockwise ones Babylon expects, so the indices stay as they are.
  const outIndices = Uint32Array.from(indices);
  return {
    positions: outPositions, normals: outNormals, colors: Float32Array.from(colors), indices: outIndices,
    muzzle: [0, 0, tip + 0.5 - origin[0]],
  };
}

/** Fetches and parses every gun, in WEAPONS order; guns sharing a model load it once. */
export async function loadGuns(): Promise<GunModel[]> {
  const byFile = new Map<string, Promise<GunModel>>();
  return Promise.all(WEAPONS.map(w => {
    let model = byFile.get(w.model);
    if (!model) {
      const url = URLS[w.model];
      if (!url) throw new Error(`No model for ${w.name}`);
      model = fetch(url).then(async response => {
        if (!response.ok) throw new Error(`Couldn't load ${w.model}: ${response.status}`);
        return parseGun(await response.arrayBuffer());
      });
      byFile.set(w.model, model);
    }
    return model;
  }));
}
