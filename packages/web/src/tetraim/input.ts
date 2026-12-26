import { Button, MAX_PITCH } from "@42tris/tetraim";
import { DEFAULT_BINDINGS, keyMaps, type Bindings, type KeyMaps } from "./bindings";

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
  /** Tetris mode switched on with its key: stays on until the key is pressed again. */
  private tetrisLocked = false;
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
  /** False once the browser rejects unadjustedMovement (e.g. Firefox/Zen on Linux). */
  private rawMouse = true;
  onLockChange: (locked: boolean) => void = () => {};
  /** Keyboard input is read while true, locked or not. */
  active = true;

  /** The current key tables; rebuilt when bindings change. */
  private maps: KeyMaps = keyMaps(DEFAULT_BINDINGS);

  set bindings(b: Bindings) {
    this.maps = keyMaps(b);
    this.release();
  }

  constructor(private readonly canvas: HTMLCanvasElement) {
    const doc = canvas.ownerDocument;
    const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void) => {
      doc.addEventListener(type, fn);
      this.disposers.push(() => doc.removeEventListener(type, fn));
    };
    on("keydown", e => {
      // Keys keep working with the mouse free (there's no pause), but never
      // while typing in a field or after the match is left.
      if (!this.active) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      const m = this.maps;
      if (m.move[e.code] || m.tetrisPress[e.code] || m.pieceHeld[e.code] || m.piecePress[e.code] || m.modeToggle[e.code]) e.preventDefault();
      if (e.repeat) return;
      if (m.modeToggle[e.code]) { this.tetrisLocked = !this.tetrisLocked; return; }
      this.held.add(e.code);
      // Held keys count for at least one tick, so a very quick tap still moves the piece.
      this.presses |= (m.piecePress[e.code] ?? 0) | (m.pieceHeld[e.code] ?? 0);
      if (this.tetrisMode) this.presses |= (m.tetrisPress[e.code] ?? 0) | (m.tetrisHeld[e.code] ?? 0);
      else this.tapped |= m.move[e.code] ?? 0;
    });
    on("keyup", e => { this.held.delete(e.code); });
    on("mousemove", e => {
      if (!this.locked || performance.now() < this.settleUntil) return;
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
    on("pointerlockchange", () => {
      // Use performance.now() instead of event.timeStamp: on Linux Wayland, Gecko
      // can emit negative relative mousemove timestamps, which would fail a
      // comparison against pointerlockchange's timestamp forever.
      this.settleUntil = performance.now() + 100;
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
    this.triggerSpent = false;
    this.tetrisHeld = false;
    this.presses = 0;
    this.tapped = 0;
  }

  /** Whether the movement keys steer the piece: right click held, or tetris mode switched on. */
  get tetrisMode(): boolean {
    return this.tetrisHeld || this.tetrisLocked;
  }

  get locked(): boolean {
    return this.canvas.ownerDocument.pointerLockElement === this.canvas;
  }

  /** Whether the keyboard is driving the tetris board: tetris mode, or an arrow key held. */
  get playingTetris(): boolean {
    return this.tetrisMode || [...this.held].some(code => this.maps.pieceHeld[code] || this.maps.piecePress[code]);
  }

  async lock(): Promise<void> {
    if (this.rawMouse) {
      try {
        // Raw mouse input where supported: no OS acceleration.
        await this.canvas.requestPointerLock({ unadjustedMovement: true });
        return;
      } catch (err) {
        const name = (err as { name?: unknown } | null)?.name;
        if (name === "NotSupportedError" || err instanceof TypeError) {
          this.rawMouse = false;
        } else {
          /* user gesture required or lock denied; the overlay asks again */
          return;
        }
      }
    }
    try {
      await this.canvas.requestPointerLock();
    } catch { /* user gesture required; the overlay asks again */ }
  }

  /** Button bitmask for this tick. Semi-automatic weapons need a fresh click per shot. */
  buttons(): number {
    let bits = this.tapped & ~Button.Fire;
    if (!this.tetrisMode) for (const code of this.held) bits |= this.maps.move[code] ?? 0;
    const fire = (this.fireHeld || (this.tapped & Button.Fire) !== 0) && (this.automatic || !this.triggerSpent);
    this.tapped = 0;
    return bits | (fire ? Button.Fire : 0);
  }

  /** Tetris keys for this tick: held directions plus presses since the last call. */
  tetrisKeys(): number {
    let bits = this.presses;
    this.presses = 0;
    for (const code of this.held) {
      bits |= this.maps.pieceHeld[code] ?? 0;
      if (this.tetrisMode) bits |= this.maps.tetrisHeld[code] ?? 0;
    }
    return bits;
  }

  /** Tells the input the predicted weapon fired, which spends a semi-auto trigger. */
  fired() {
    // A click released before the tick that fired it leaves nothing to spend:
    // the next click must fire again.
    if (this.fireHeld) this.triggerSpent = true;
  }

  dispose() {
    for (const d of this.disposers) d();
    if (this.locked) this.canvas.ownerDocument.exitPointerLock();
  }
}
