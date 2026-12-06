import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color.js";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { Engine } from "@babylonjs/core/Engines/engine.js";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight.js";
import { Scene } from "@babylonjs/core/scene.js";
import { advanceArenaPlayer, ARENA_EYE_HEIGHT, type ArenaPlayerState } from "./arena-movement";

function material(scene: Scene, name: string, color: Color3, emissive = Color3.Black()) {
  const result = new StandardMaterial(name, scene);
  result.diffuseColor = color;
  result.emissiveColor = emissive;
  result.specularColor = new Color3(0.08, 0.1, 0.12);
  return result;
}

function box(scene: Scene, name: string, position: Vector3, dimensions: Vector3, surface: StandardMaterial): Mesh {
  const mesh = MeshBuilder.CreateBox(name, {
    width: dimensions.x,
    height: dimensions.y,
    depth: dimensions.z,
  }, scene);
  mesh.position.copyFrom(position);
  mesh.material = surface;
  return mesh;
}

function createArena(scene: Scene) {
  const floor = material(scene, "arena-floor", new Color3(0.12, 0.16, 0.18));
  const walls = material(scene, "arena-walls", new Color3(0.18, 0.23, 0.26));
  const cover = material(scene, "arena-cover", new Color3(0.25, 0.3, 0.32));
  const cyan = material(scene, "arena-cyan", new Color3(0.05, 0.75, 0.82), new Color3(0.02, 0.2, 0.23));
  const orange = material(scene, "arena-orange", new Color3(0.95, 0.4, 0.13), new Color3(0.2, 0.06, 0.01));

  const ground = MeshBuilder.CreateGround("arena-ground", { width: 24, height: 24 }, scene);
  ground.material = floor;

  for (let coordinate = -10; coordinate <= 10; coordinate += 2) {
    box(scene, `floor-line-x-${coordinate}`, new Vector3(coordinate, 0.012, 0),
      new Vector3(0.025, 0.01, 24), cyan);
    box(scene, `floor-line-z-${coordinate}`, new Vector3(0, 0.013, coordinate),
      new Vector3(24, 0.01, 0.025), cyan);
  }

  box(scene, "north-wall", new Vector3(0, 2, 12), new Vector3(24, 4, 0.7), walls);
  box(scene, "south-wall", new Vector3(0, 2, -12), new Vector3(24, 4, 0.7), walls);
  box(scene, "east-wall", new Vector3(12, 2, 0), new Vector3(0.7, 4, 24), walls);
  box(scene, "west-wall", new Vector3(-12, 2, 0), new Vector3(0.7, 4, 24), walls);

  for (const [index, coordinate] of [-11.55, 11.55].entries()) {
    box(scene, `north-trim-${index}`, new Vector3(coordinate, 4.05, 0),
      new Vector3(0.08, 0.08, 22.8), cyan);
    box(scene, `east-trim-${index}`, new Vector3(0, 4.05, coordinate),
      new Vector3(22.8, 0.08, 0.08), orange);
  }

  box(scene, "center-cover", new Vector3(0, 0.65, 0), new Vector3(3.2, 1.3, 1.2), cover);
  box(scene, "west-cover", new Vector3(-5, 0.65, 4), new Vector3(1.2, 1.3, 3.2), cover);
  box(scene, "east-cover", new Vector3(5, 0.65, -4), new Vector3(1.2, 1.3, 3.2), cover);
}

export interface MountedArena {
  dispose(): void;
}

export function mountArena(
  canvas: HTMLCanvasElement,
  startButton: HTMLButtonElement,
  exitButton: HTMLButtonElement,
  status: HTMLElement,
  onPointerLockChange: (locked: boolean) => void,
  onExit: () => void,
): MountedArena {
  const engine = new Engine(canvas, true, { antialias: true, stencil: true });
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.025, 0.04, 0.05, 1);
  new HemisphericLight("arena-light", new Vector3(0.2, 1, -0.2), scene).intensity = 0.9;
  createArena(scene);

  const camera = new UniversalCamera("arena-player", new Vector3(0, ARENA_EYE_HEIGHT, -8), scene);
  camera.minZ = 0.1;
  camera.fov = 1.05;
  camera.inertia = 0;
  camera.angularSensibility = 1800;
  camera.keysUp = [];
  camera.keysDown = [];
  camera.keysLeft = [];
  camera.keysRight = [];
  camera.keysUpward = [];
  camera.keysDownward = [];
  camera.keysRotateLeft = [];
  camera.keysRotateRight = [];
  camera.keysRotateUp = [];
  camera.keysRotateDown = [];
  camera.attachControl(canvas, true);

  let player: ArenaPlayerState = { x: 0, y: ARENA_EYE_HEIGHT, z: -8, verticalVelocity: 0 };
  const keys = new Set<string>();
  let jumpQueued = false;

  function keyDown(event: KeyboardEvent) {
    if (event.code === "Space" || event.code.startsWith("Arrow")) event.preventDefault();
    if (["KeyW", "KeyA", "KeyS", "KeyD"].includes(event.code)) keys.add(event.code);
    if (event.code === "Space" && !event.repeat) jumpQueued = true;
  }
  function keyUp(event: KeyboardEvent) {
    keys.delete(event.code);
  }
  function clearKeys() {
    keys.clear();
    jumpQueued = false;
  }
  async function capturePointer() {
    try {
      await canvas.requestPointerLock();
      canvas.focus({ preventScroll: true });
    } catch {
      status.textContent = "Mouse capture unavailable; move the cursor over the arena to look around.";
    }
  }
  function pointerLockChanged() {
    const locked = document.pointerLockElement === canvas;
    startButton.hidden = locked;
    onPointerLockChange(locked);
    if (!locked) clearKeys();
  }
  function resize() {
    engine.resize();
  }

  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("blur", clearKeys);
  window.addEventListener("resize", resize);
  canvas.addEventListener("click", capturePointer);
  startButton.addEventListener("click", capturePointer);
  exitButton.addEventListener("click", onExit);
  document.addEventListener("pointerlockchange", pointerLockChanged);

  const updatePlayer = scene.onBeforeRenderObservable.add(() => {
    const delta = Math.min(engine.getDeltaTime() / 1000, 0.05);
    player = advanceArenaPlayer(player, camera.rotation.y, keys, jumpQueued, delta);
    jumpQueued = false;
    camera.position.set(player.x, player.y, player.z);
  });
  const render = () => scene.render();
  engine.runRenderLoop(render);

  return {
    dispose() {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", clearKeys);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("click", capturePointer);
      startButton.removeEventListener("click", capturePointer);
      exitButton.removeEventListener("click", onExit);
      document.removeEventListener("pointerlockchange", pointerLockChanged);
      scene.onBeforeRenderObservable.remove(updatePlayer);
      engine.stopRenderLoop(render);
      camera.detachControl();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      scene.dispose();
      engine.dispose();
    },
  };
}
