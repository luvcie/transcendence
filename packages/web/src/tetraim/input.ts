import { Button, MAX_PITCH, WEAPONS } from "@42tris/tetraim";

const KEYS: Record<string, number> = {
  KeyW: Button.Forward, ArrowUp: Button.Forward,
  KeyS: Button.Back, ArrowDown: Button.Back,
  KeyA: Button.Left, ArrowLeft: Button.Left,
  KeyD: Button.Right, ArrowRight: Button.Right,
  Space: Button.Jump,
};

/**
 * Keyboard and mouse state for the arena. Mouse look updates yaw/pitch on
 * every mouse event, so the camera turns at display rate even though inputs
 * go to the server at the fixed tick rate.
 */
export class ArenaInput {
  yaw = 0;
  pitch = 0;
  weapon = 0;
  sensitivity = 0.0022;
  private held = 0;
  private fireHeld = false;
  /** Set once a semi-automatic weapon fired; cleared when the button is released. */
  private triggerSpent = false;
  private readonly disposers: (() => void)[] = [];
  /** Mouse movement is ignored until then: browsers can report a bogus jump right after locking. */
  private settleUntil = 0;
  onLockChange: (locked: boolean) => void = () => {};
  onWeaponChange: (weapon: number) => void = () => {};

  constructor(private readonly canvas: HTMLCanvasElement) {
    const doc = canvas.ownerDocument;
    const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void) => {
      doc.addEventListener(type, fn);
      this.disposers.push(() => doc.removeEventListener(type, fn));
    };
    on("keydown", e => {
      if (!this.locked) return;
      const bit = KEYS[e.code];
      if (bit) { this.held |= bit; e.preventDefault(); }
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (digit) this.selectWeapon(Number(digit[1]) - 1);
      if (e.code === "KeyQ") this.selectWeapon((this.weapon + WEAPONS.length - 1) % WEAPONS.length);
    });
    on("keyup", e => {
      const bit = KEYS[e.code];
      if (bit) this.held &= ~bit;
    });
    on("mousemove", e => {
      if (!this.locked || e.timeStamp < this.settleUntil) return;
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.yaw += e.movementX * this.sensitivity;
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch - e.movementY * this.sensitivity));
    });
    on("mousedown", e => {
      if (this.locked && e.button === 0) this.fireHeld = true;
    });
    on("mouseup", e => {
      if (e.button === 0) { this.fireHeld = false; this.triggerSpent = false; }
    });
    on("wheel", e => {
      if (!this.locked || e.deltaY === 0) return;
      const step = e.deltaY > 0 ? 1 : WEAPONS.length - 1;
      this.selectWeapon((this.weapon + step) % WEAPONS.length);
    });
    on("pointerlockchange", e => {
      this.settleUntil = e.timeStamp + 100;
      if (!this.locked) { this.held = 0; this.fireHeld = false; }
      this.onLockChange(this.locked);
    });
    const blur = () => { this.held = 0; this.fireHeld = false; };
    window.addEventListener("blur", blur);
    this.disposers.push(() => window.removeEventListener("blur", blur));
  }

  get locked(): boolean {
    return this.canvas.ownerDocument.pointerLockElement === this.canvas;
  }

  async lock(): Promise<void> {
    try {
      // Raw mouse input where supported: no OS acceleration.
      await this.canvas.requestPointerLock({ unadjustedMovement: true });
    } catch {
      try { await this.canvas.requestPointerLock(); } catch { /* user gesture required; the overlay asks again */ }
    }
  }

  selectWeapon(index: number) {
    if (index < 0 || index >= WEAPONS.length || index === this.weapon) return;
    this.weapon = index;
    this.triggerSpent = false;
    this.onWeaponChange(index);
  }

  /** Button bitmask for this tick. Semi-automatic weapons need a fresh click per shot. */
  buttons(): number {
    const automatic = WEAPONS[this.weapon]!.automatic;
    const fire = this.fireHeld && (automatic || !this.triggerSpent);
    return this.held | (fire ? Button.Fire : 0);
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
