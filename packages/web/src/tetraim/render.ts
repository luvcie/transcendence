import { Engine } from "@babylonjs/core/Engines/engine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector2, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { ARENA, CELL, EYE_OFFSET, PLAYER_HALF_HEIGHT } from "@42tris/tetraim";
import { BoxBuilder, hexColor } from "./geometry";
import type { GunModel } from "./gun-models";

const SKY = hexColor("#0c0f1c");
export const PLAYER_COLOR = "#2f6bff";
/** Where the first-person gun sits relative to the eye, and its size per cube. */
export const VIEW_MODEL_POSITION = new Vector3(0.13, -0.12, 0.2);
const VIEW_MODEL_CUBE = 0.035;

ShaderStore.ShadersStore.tetraimBlockVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
attribute vec4 color;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUV;
varying vec3 vColor;
void main(void) {
  vec4 wp = world * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(world) * normal);
  vUV = uv;
  vColor = color.rgb;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

// Flat-shaded minos: one fake sun, darker bevel near each cell edge, a crisp
// outline exactly on the edge, and distance fog. No textures, no lights.
ShaderStore.ShadersStore.tetraimBlockFragmentShader = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUV;
varying vec3 vColor;
uniform vec3 cameraPosition;
uniform vec3 fogColor;
uniform vec2 fogRange;
uniform vec3 tint;
uniform float flash;
void main(void) {
  vec3 n = normalize(vNormal);
  float sun = max(dot(n, normalize(vec3(0.45, 0.85, 0.3))), 0.0);
  float shade = 0.52 + 0.48 * sun + 0.06 * n.y;
  vec2 toEdge = 0.5 - abs(fract(vUV) - 0.5);
  vec2 px = toEdge / max(fwidth(vUV), vec2(1e-5));
  float outline = 1.0 - clamp(min(px.x, px.y) - 0.6, 0.0, 1.0);
  float bevel = smoothstep(0.0, 0.08, min(toEdge.x, toEdge.y));
  vec3 col = vColor * tint * shade * mix(0.74, 1.0, bevel);
  col = mix(col, col * 0.4, outline);
  col = mix(col, vec3(1.0), flash);
  float fog = clamp((length(vWorldPos - cameraPosition) - fogRange.x) / (fogRange.y - fogRange.x), 0.0, 1.0);
  gl_FragColor = vec4(mix(col, fogColor, fog * 0.9), 1.0);
}`;

ShaderStore.ShadersStore.tetraimGlowVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec4 color;
uniform mat4 worldViewProjection;
varying vec4 vColor;
void main(void) {
  vColor = color;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

ShaderStore.ShadersStore.tetraimGlowFragmentShader = `
precision highp float;
varying vec4 vColor;
void main(void) {
  gl_FragColor = vec4(vColor.rgb * vColor.a, 1.0);
}`;

function blockMaterial(scene: Scene, name: string, fog = true): ShaderMaterial {
  const m = new ShaderMaterial(name, scene, { vertex: "tetraimBlock", fragment: "tetraimBlock" }, {
    attributes: ["position", "normal", "uv", "color"],
    uniforms: ["world", "worldViewProjection", "cameraPosition", "fogColor", "fogRange", "tint", "flash"],
  });
  m.setColor3("fogColor", new Color3(...SKY));
  m.setVector2("fogRange", fog ? new Vector2(28, 95) : new Vector2(1e4, 2e4));
  m.setColor3("tint", Color3.White());
  m.setFloat("flash", 0);
  return m;
}

function meshFrom(scene: Scene, name: string, builder: BoxBuilder, material: ShaderMaterial, updatable = false): Mesh {
  const mesh = new Mesh(name, scene);
  builder.build().applyToMesh(mesh, updatable);
  mesh.material = material;
  mesh.isPickable = false;
  return mesh;
}

/**
 * A gun from its model, scaled so one tetromino cube is `cube` metres. The
 * models carry their own bevels, so the block shader's outline is turned off
 * by giving every vertex the same uv.
 */
function gunMesh(scene: Scene, model: GunModel, index: number, cube: number, material: ShaderMaterial): { mesh: Mesh; muzzle: Vector3 } {
  const data = new VertexData();
  data.positions = model.positions;
  data.normals = model.normals;
  data.colors = model.colors;
  data.uvs = new Float32Array((model.positions.length / 3) * 2).fill(0.5);
  data.indices = model.indices;
  const mesh = new Mesh(`gun-${index}`, scene);
  data.applyToMesh(mesh, false);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.scaling.setAll(cube);
  return { mesh, muzzle: new Vector3(...model.muzzle) };
}

interface FxBox {
  life: number; maxLife: number;
  // tracer: from a to b; particle: position + velocity
  kind: "tracer" | "particle" | "flash";
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  vx: number; vy: number; vz: number;
  size: number;
  r: number; g: number; b: number;
}

/**
 * All transient effects (tracers, mino debris, muzzle flashes) live in one
 * dynamic mesh rewritten each frame: one draw call however busy it gets.
 */
class FxBatch {
  private static readonly CAPACITY = 128;
  private readonly boxes: FxBox[] = [];
  private readonly mesh: Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private active = 0;

  constructor(scene: Scene) {
    const builder = new BoxBuilder();
    for (let i = 0; i < FxBatch.CAPACITY; i++) builder.box(0, 0, 0, 0, 0, 0, [0, 0, 0]);
    const material = new ShaderMaterial("fx", scene, { vertex: "tetraimGlow", fragment: "tetraimGlow" }, {
      attributes: ["position", "color"], uniforms: ["worldViewProjection"],
    });
    material.backFaceCulling = false;
    this.mesh = meshFrom(scene, "fx", builder, material, true);
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.positions = new Float32Array(FxBatch.CAPACITY * 24 * 3);
    this.colors = new Float32Array(FxBatch.CAPACITY * 24 * 4);
    this.mesh.isVisible = false;
  }

  private add(box: FxBox) {
    if (this.boxes.length >= FxBatch.CAPACITY) this.boxes.shift();
    this.boxes.push(box);
  }

  tracer(from: Vector3, to: Vector3, color: string, width: number, life = 0.09) {
    const [r, g, b] = hexColor(color);
    this.add({ kind: "tracer", life, maxLife: life, ax: from.x, ay: from.y, az: from.z, bx: to.x, by: to.y, bz: to.z, vx: 0, vy: 0, vz: 0, size: width, r, g, b });
  }

  flash(at: Vector3, color: string, size: number) {
    const [r, g, b] = hexColor(color);
    this.add({ kind: "flash", life: 0.05, maxLife: 0.05, ax: at.x, ay: at.y, az: at.z, bx: 0, by: 0, bz: 0, vx: 0, vy: 0, vz: 0, size, r: 0.5 + r / 2, g: 0.5 + g / 2, b: 0.5 + b / 2 });
  }

  /** Little minos bursting out of an impact. */
  burst(at: Vector3, color: string, count: number, speed: number, size: number) {
    const [r, g, b] = hexColor(color);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, up = Math.random() * 0.9 + 0.2, s = speed * (0.4 + Math.random() * 0.6);
      this.add({
        kind: "particle", life: 0.5 + Math.random() * 0.4, maxLife: 0.9, ax: at.x, ay: at.y, az: at.z, bx: 0, by: 0, bz: 0,
        vx: Math.cos(a) * s, vy: up * s, vz: Math.sin(a) * s, size, r, g, b,
      });
    }
  }

  update(dt: number) {
    const boxes = this.boxes;
    for (let i = boxes.length - 1; i >= 0; i--) {
      const f = boxes[i]!;
      f.life -= dt;
      if (f.life <= 0) { boxes.splice(i, 1); continue; }
      if (f.kind === "particle") {
        f.vy -= 14 * dt;
        f.ax += f.vx * dt; f.ay += f.vy * dt; f.az += f.vz * dt;
        if (f.ay < 0.05) { f.ay = 0.05; f.vy *= -0.3; f.vx *= 0.6; f.vz *= 0.6; }
      }
    }
    const total = Math.max(this.active, boxes.length);
    if (total === 0) return;
    const pos = this.positions, col = this.colors;
    for (let i = 0; i < total; i++) {
      const f = boxes[i];
      if (!f) { pos.fill(0, i * 72, i * 72 + 72); continue; }
      const k = f.life / f.maxLife;
      if (f.kind === "tracer") this.writeBeam(i, f.ax, f.ay, f.az, f.bx, f.by, f.bz, f.size * k);
      else {
        const s = f.kind === "flash" ? f.size * (0.6 + k * 0.4) : f.size * Math.min(1, k * 2);
        this.writeBeam(i, f.ax, f.ay - s, f.az, f.ax, f.ay + s, f.az, s);
      }
      const bright = f.kind === "particle" ? 0.9 : 1.6 * k + 0.2;
      for (let v = 0; v < 24; v++) {
        const o = (i * 24 + v) * 4;
        col[o] = f.r; col[o + 1] = f.g; col[o + 2] = f.b; col[o + 3] = bright;
      }
    }
    this.active = boxes.length;
    this.mesh.updateVerticesData(VertexBuffer.PositionKind, pos, false, false);
    this.mesh.updateVerticesData(VertexBuffer.ColorKind, col, false, false);
    this.mesh.isVisible = boxes.length > 0;
  }

  /** A square-section box from a to b; all 24 vertices of slot i. */
  private writeBeam(i: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, half: number) {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    // Any vector not parallel to d gives a perpendicular basis.
    let px = -dz, py = 0, pz = dx;
    if (Math.abs(dy) > 0.9) { px = 1; py = 0; pz = 0; }
    const pl = Math.hypot(px, py, pz);
    px = (px / pl) * half; py = (py / pl) * half; pz = (pz / pl) * half;
    const qx = (dy * pz - dz * py), qy = (dz * px - dx * pz), qz = (dx * py - dy * px);
    const corner = (end: number, s: number, t: number): [number, number, number] => {
      const ox = end ? bx : ax, oy = end ? by : ay, oz = end ? bz : az;
      return [ox + px * s + qx * t, oy + py * s + qy * t, oz + pz * s + qz * t];
    };
    // 6 faces × 4 corners; the winding doesn't matter (double sided).
    const quads: [number, number, number][][] = [
      [corner(0, -1, -1), corner(1, -1, -1), corner(1, 1, -1), corner(0, 1, -1)],
      [corner(0, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(0, 1, 1)],
      [corner(0, -1, -1), corner(1, -1, -1), corner(1, -1, 1), corner(0, -1, 1)],
      [corner(0, 1, -1), corner(1, 1, -1), corner(1, 1, 1), corner(0, 1, 1)],
      [corner(0, -1, -1), corner(0, 1, -1), corner(0, 1, 1), corner(0, -1, 1)],
      [corner(1, -1, -1), corner(1, 1, -1), corner(1, 1, 1), corner(1, -1, 1)],
    ];
    let o = i * 72;
    for (const q of quads) for (const c of q) { this.positions[o++] = c[0]; this.positions[o++] = c[1]; this.positions[o++] = c[2]; }
  }
}

export interface PlayerModel {
  root: TransformNode;
  weaponPivot: TransformNode;
  weapons: Mesh[];
  material: ShaderMaterial;
  setWeapon(index: number): void;
  muzzleWorld(): Vector3;
}

export interface ViewModel {
  root: TransformNode;
  weapons: Mesh[];
  muzzles: Vector3[];
  setWeapon(index: number): void;
  muzzleWorld(): Vector3;
}

export class TetraimRenderer {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly camera: FreeCamera;
  readonly fx: FxBatch;
  readonly opponent: PlayerModel;
  readonly viewModel: ViewModel;
  private scaling = 1;
  private slowTime = 0;
  private fastTime = 0;

  constructor(readonly canvas: HTMLCanvasElement, guns: readonly GunModel[], options: { antialias: boolean }) {
    this.engine = new Engine(canvas, options.antialias, {
      stencil: false, preserveDrawingBuffer: false, powerPreference: "high-performance", audioEngine: false,
      doNotHandleContextLost: true, adaptToDeviceRatio: false,
    }, false);
    const scene = new Scene(this.engine, { useGeometryUniqueIdsMap: true, useMaterialMeshMap: true });
    scene.clearColor = new Color4(SKY[0], SKY[1], SKY[2], 1);
    scene.skipPointerMovePicking = true;
    scene.skipFrustumClipping = false;
    scene.detachControl();
    // The view model draws over the world so it never clips into walls.
    scene.setRenderingAutoClearDepthStencil(1, true, true, false);
    this.scene = scene;

    const camera = new FreeCamera("eye", new Vector3(0, 2, 0), scene);
    camera.inputs.clear();
    camera.minZ = 0.05;
    camera.maxZ = 160;
    camera.fovMode = Camera.FOVMODE_HORIZONTAL_FIXED;
    camera.fov = (100 * Math.PI) / 180;
    this.camera = camera;

    const worldMaterial = blockMaterial(scene, "arena");
    this.buildArena(worldMaterial);

    this.opponent = this.buildPlayer(guns);
    this.viewModel = this.buildViewModel(guns);
    this.fx = new FxBatch(scene);
    // Everything is set up; stop Babylon re-checking materials every frame.
    scene.blockMaterialDirtyMechanism = true;
  }

  private buildArena(material: ShaderMaterial) {
    const b = new BoxBuilder();
    for (const box of ARENA) {
      const cell = box.kind === "cover" ? 2 : box.kind === "floor" ? 2 : 2;
      // Steps and low walls get cells sized to themselves so each reads as one block.
      const small = box.kind === "cover" && Math.min(box.hx, box.hy, box.hz) < 0.8;
      b.box(box.x, box.y, box.z, box.hx, box.hy, box.hz, hexColor(box.color), small ? Math.max(0.5, Math.min(box.hx, box.hy, box.hz) * 2) : cell);
    }
    // Decoration: giant tetrominoes drifting outside the arena (no collision).
    const deco: [number, number, number, number, readonly (readonly [number, number])[], string][] = [
      [-46, 18, -30, 4, [[0, 0], [1, 0], [2, 0], [3, 0]], "#2fd5e6"],
      [40, 24, -42, 4, [[0, 0], [1, 0], [1, 1], [2, 1]], "#ff4d5e"],
      [52, 14, 26, 4, [[0, 0], [1, 0], [2, 0], [1, 1]], "#a64dff"],
      [-38, 28, 44, 4, [[0, 0], [0, 1], [1, 0], [1, 1]], "#f2d43a"],
      [6, 34, 60, 4, [[0, 0], [1, 0], [2, 0], [2, 1]], "#ff9a1f"],
      [-8, 30, -62, 4, [[0, 1], [1, 1], [1, 0], [2, 0]], "#3ddc5a"],
    ];
    for (const [x, y, z, s, cells, color] of deco) {
      for (const [cx, cy] of cells) b.box(x + cx * s, y + cy * s, z, s / 2, s / 2, s / 2, hexColor(color), s);
    }
    const mesh = meshFrom(this.scene, "arena", b, material);
    // Static: freeze its matrix and skip bounding updates (it's always drawn anyway).
    mesh.doNotSyncBoundingInfo = true;
    mesh.freezeWorldMatrix();
    mesh.alwaysSelectAsActiveMesh = true;
  }

  private buildPlayer(guns: readonly GunModel[]): PlayerModel {
    const scene = this.scene;
    const material = blockMaterial(scene, "opponent");
    const b = new BoxBuilder();
    const blue = hexColor(PLAYER_COLOR);
    // The I tetromino, standing: four cubes, collider centre at the origin.
    for (let i = 0; i < 4; i++) b.box(0, -PLAYER_HALF_HEIGHT + CELL * (i + 0.5), 0, CELL / 2, CELL / 2, CELL / 2, blue, CELL);
    // A visor on the top cube shows which way it faces.
    b.box(0, EYE_OFFSET, CELL / 2 + 0.01, CELL * 0.38, 0.06, 0.02, [0.85, 0.95, 1], 10);
    const root = new TransformNode("opponent", scene);
    const body = meshFrom(scene, "opponent-body", b, material);
    body.parent = root;
    const weaponPivot = new TransformNode("opponent-weapon", scene);
    weaponPivot.parent = root;
    weaponPivot.position.set(CELL / 2 + 0.08, EYE_OFFSET - 0.4, 0.05);
    const built = guns.map((g, i) => gunMesh(scene, g, i, 0.1, material));
    for (const w of built) w.mesh.parent = weaponPivot;
    root.setEnabled(false);
    const tmp = new Vector3();
    let current = 0;
    return {
      root, weaponPivot, material, weapons: built.map(w => w.mesh),
      setWeapon(index) {
        current = index;
        built.forEach((w, i) => w.mesh.setEnabled(i === index));
      },
      muzzleWorld() {
        const w = built[current]!;
        w.mesh.computeWorldMatrix(true);
        return Vector3.TransformCoordinatesToRef(w.muzzle, w.mesh.getWorldMatrix(), tmp);
      },
    };
  }

  private buildViewModel(guns: readonly GunModel[]): ViewModel {
    const scene = this.scene;
    const material = blockMaterial(scene, "view-model", false);
    const root = new TransformNode("view-model", scene);
    root.parent = this.camera;
    root.position.copyFrom(VIEW_MODEL_POSITION);
    const built = guns.map((g, i) => gunMesh(scene, g, i, VIEW_MODEL_CUBE, material));
    for (const w of built) {
      w.mesh.parent = root;
      w.mesh.renderingGroupId = 1;
      w.mesh.alwaysSelectAsActiveMesh = true;
    }
    const tmp = new Vector3();
    let current = 0;
    return {
      root, weapons: built.map(w => w.mesh), muzzles: built.map(w => w.muzzle),
      setWeapon(index) {
        current = index;
        built.forEach((w, i) => w.mesh.setEnabled(i === index));
      },
      muzzleWorld() {
        const w = built[current]!;
        w.mesh.computeWorldMatrix(true);
        return Vector3.TransformCoordinatesToRef(w.muzzle, w.mesh.getWorldMatrix(), tmp);
      },
    };
  }

  setFov(degrees: number) {
    this.camera.fov = (degrees * Math.PI) / 180;
  }

  resize() {
    this.engine.resize();
  }

  /**
   * Keeps the frame rate up on weak machines: renders fewer pixels while the
   * frame rate stays below 55 fps, and claws resolution back when there's headroom.
   */
  adaptResolution(dt: number) {
    const fps = this.engine.getFps();
    if (fps < 55) { this.slowTime += dt; this.fastTime = 0; }
    else if (fps > 59) { this.fastTime += dt; this.slowTime = 0; }
    if (this.slowTime > 1.5 && this.scaling < 2) {
      this.scaling = Math.min(2, this.scaling + 0.25);
      this.engine.setHardwareScalingLevel(this.scaling);
      this.slowTime = 0;
    } else if (this.fastTime > 6 && this.scaling > 1) {
      this.scaling = Math.max(1, this.scaling - 0.25);
      this.engine.setHardwareScalingLevel(this.scaling);
      this.fastTime = 0;
    }
  }

  get renderScale(): number { return 1 / this.scaling; }

  dispose() {
    this.engine.dispose();
  }
}
