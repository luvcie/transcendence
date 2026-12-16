import { Button, MAX_PITCH, TetrisKey } from "@42tris/tetraim";

const MOVE_KEYS: Record<string, number> = {
  KeyW: Button.Forward, KeyS: Button.Back, KeyA: Button.Left, KeyD: Button.Right,
  Space: Button.Jump,
  KeyR: Button.Reload,
};

/** While the right mouse button is held, these keys play tetris instead of moving. */
const TETRIS_HELD: Record<string, number> = { KeyA: TetrisKey.Left, KeyD: TetrisKey.Right };
const TETRIS_PRESS: Record<string, number> = { KeyS: TetrisKey.Rotate, KeyW: TetrisKey.Flip, Space: TetrisKey.Drop };
/**
 * The arrow keys, laid out like WASD, and both Ctrl keys (hard drop) always
 * play tetris, so you can move and stack at once.
 */
const ARROW_HELD: Record<string, number> = { ArrowLeft: TetrisKey.Left, ArrowRight: TetrisKey.Right };
const ARROW_PRESS: Record<string, number> = {
  ArrowDown: TetrisKey.Rotate, ArrowUp: TetrisKey.Flip, ControlLeft: TetrisKey.Drop, ControlRight: TetrisKey.Drop,
};

/**
 * Keyboard and mouse state for the arena. Mouse look updates yaw/pitch on
 * every mouse event, so the camera turns at display rate even though inputs
 * go to the server at the fixed tick rate.
 */
export class ArenaInput {
  yaw = 0;
  pitch = 0;
  sensitivity = 0.0022;
  /** Whether the current gun fires while the button is held. */
  automatic = false;
  private held = new Set<string>();
  private fireHeld = false;
  private tetrisHeld = false;
  /** Tetris presses since the last input was built. */
  private presses = 0;
  /**
   * Buttons pressed since the last input was built: a tap shorter than one
   * 60 Hz tick still counts.
   */
  private tapped = 0;
  /** Set once a semi-automatic weapon fired; cleared when the button is released. */
  private triggerSpent = false;
  private readonly disposers: (() => void)[] = [];
  /** Mouse movement is ignored until then: browsers can report a bogus jump right after locking. */
  private settleUntil = 0;
  onLockChange: (locked: boolean) => void = () => {};

  constructor(private readonly canvas: HTMLCanvasElement) {
    const doc = canvas.ownerDocument;
    const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void) => {
      doc.addEventListener(type, fn);
      this.disposers.push(() => doc.removeEventListener(type, fn));
    };
    on("keydown", e => {
      if (!this.locked) return;
      if (MOVE_KEYS[e.code] || TETRIS_PRESS[e.code] || ARROW_HELD[e.code] || ARROW_PRESS[e.code]) e.preventDefault();
      if (e.repeat) return;
      this.held.add(e.code);
      this.presses |= ARROW_PRESS[e.code] ?? 0;
      if (this.tetrisHeld) this.presses |= TETRIS_PRESS[e.code] ?? 0;
      else this.tapped |= MOVE_KEYS[e.code] ?? 0;
    });
    on("keyup", e => { this.held.delete(e.code); });
    on("mousemove", e => {
      if (!this.locked || e.timeStamp < this.settleUntil) return;
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.yaw += e.movementX * this.sensitivity;
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch - e.movementY * this.sensitivity));
    });
    on("mousedown", e => {
      if (!this.locked) return;
      if (e.button === 0) { this.fireHeld = true; this.tapped |= Button.Fire; }
      if (e.button === 2) this.tetrisHeld = true;
    });
    on("mouseup", e => {
      if (e.button === 0) { this.fireHeld = false; this.triggerSpent = false; }
      if (e.button === 2) this.tetrisHeld = false;
    });
    on("contextmenu", e => { if (this.locked) e.preventDefault(); });
    on("pointerlockchange", e => {
      this.settleUntil = e.timeStamp + 100;
      if (!this.locked) this.release();
      this.onLockChange(this.locked);
    });
    const blur = () => this.release();
    window.addEventListener("blur", blur);
    this.disposers.push(() => window.removeEventListener("blur", blur));
  }

  private release() {
    this.held.clear();
    this.fireHeld = false;
    this.tetrisHeld = false;
    this.presses = 0;
    this.tapped = 0;
  }

  get locked(): boolean {
    return this.canvas.ownerDocument.pointerLockElement === this.canvas;
  }

  /** Whether the keyboard is driving the tetris board: right mouse button or an arrow key held. */
  get playingTetris(): boolean {
    return this.tetrisHeld || [...this.held].some(code => ARROW_HELD[code] || ARROW_PRESS[code]);
  }

  async lock(): Promise<void> {
    try {
      // Raw mouse input where supported: no OS acceleration.
      await this.canvas.requestPointerLock({ unadjustedMovement: true });
    } catch {
      try { await this.canvas.requestPointerLock(); } catch { /* user gesture required; the overlay asks again */ }
    }
  }

  /** Button bitmask for this tick. Semi-automatic weapons need a fresh click per shot. */
  buttons(): number {
    let bits = this.tapped & ~Button.Fire;
    if (!this.tetrisHeld) for (const code of this.held) bits |= MOVE_KEYS[code] ?? 0;
    const fire = (this.fireHeld || (this.tapped & Button.Fire) !== 0) && (this.automatic || !this.triggerSpent);
    this.tapped = 0;
    return bits | (fire ? Button.Fire : 0);
  }

  /** Tetris keys for this tick: held directions plus presses since the last call. */
  tetrisKeys(): number {
    let bits = this.presses;
    this.presses = 0;
    for (const code of this.held) {
      bits |= ARROW_HELD[code] ?? 0;
      if (this.tetrisHeld) bits |= TETRIS_HELD[code] ?? 0;
    }
    return bits;
  }

  /** Tells the input the predicted weapon fired, which spends a semi-auto trigger. */
  fired() {
    this.triggerSpent = true;
  }

  dispose() {
    for (const d of this.disposers) d();
    if (this.locked) this.canvas.ownerDocument.exitPointerLock();
  }
}
