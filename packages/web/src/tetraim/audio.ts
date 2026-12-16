/**
 * Tiny synthesized sound effects: no files to download, a few oscillators
 * per sound. Created lazily on the first user gesture, as browsers require.
 */
export class ArenaAudio {
  private context: AudioContext | undefined;
  private master: GainNode | undefined;
  volume = 0.5;

  private ctx(): AudioContext | undefined {
    if (!this.context) {
      try {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.connect(this.context.destination);
      } catch { return undefined; }
    }
    if (this.context.state === "suspended") void this.context.resume();
    this.master!.gain.value = this.volume;
    return this.context;
  }

  private tone(type: OscillatorType, from: number, to: number, duration: number, gain: number, delay = 0) {
    const c = this.ctx();
    if (!c || gain <= 0.001) return;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + duration);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g).connect(this.master!);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  private noise(duration: number, gain: number, cutoff: number) {
    const c = this.ctx();
    if (!c || gain <= 0.001) return;
    const length = Math.ceil(c.sampleRate * duration);
    const buffer = c.createBuffer(1, length, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
    const src = c.createBufferSource();
    src.buffer = buffer;
    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master!);
    src.start();
  }

  /** A shot; `distance` attenuates other players' shots. */
  shot(weapon: number, distance = 0) {
    const g = 1 / (1 + distance / 12);
    switch (weapon) {
      case 1: // T-Gun: three bullets at once
        this.tone("square", 600, 160, 0.08, 0.1 * g); this.noise(0.1, 0.28 * g, 2600); break;
      case 2: // JJ-Gun: light and quick
        this.tone("square", 700, 260, 0.045, 0.08 * g); this.noise(0.04, 0.14 * g, 4200); break;
      case 3: // S-Gun
        this.tone("sawtooth", 420, 110, 0.09, 0.13 * g); this.noise(0.08, 0.22 * g, 2800); break;
      case 4: // Square-Gun: heavy thump
        this.tone("sawtooth", 180, 45, 0.25, 0.18 * g); this.noise(0.25, 0.38 * g, 1400); break;
      case 5: // I-Gun: rail crack
        this.tone("sine", 1600, 90, 0.4, 0.2 * g); this.tone("square", 80, 40, 0.3, 0.1 * g); this.noise(0.14, 0.18 * g, 6000); break;
      default: // J-Gun
        this.tone("square", 520, 140, 0.07, 0.12 * g); this.noise(0.06, 0.18 * g, 3200);
    }
  }

  reload() {
    this.tone("square", 300, 260, 0.04, 0.06);
    this.tone("square", 420, 380, 0.04, 0.06, 0.12);
  }

  upgrade() {
    this.tone("triangle", 523, 523, 0.1, 0.12);
    this.tone("triangle", 659, 659, 0.1, 0.12, 0.09);
    this.tone("triangle", 1046, 1046, 0.22, 0.12, 0.18);
  }

  hit(head: boolean) {
    this.tone("triangle", head ? 1760 : 1180, head ? 1500 : 980, 0.06, 0.16);
  }

  kill() {
    this.tone("square", 660, 660, 0.08, 0.1);
    this.tone("square", 990, 990, 0.12, 0.1, 0.08);
  }

  hurt() {
    this.tone("sawtooth", 160, 70, 0.15, 0.18);
  }

  death() {
    this.tone("sawtooth", 400, 50, 0.6, 0.18);
  }

  tick() {
    this.tone("sine", 880, 880, 0.08, 0.12);
  }

  go() {
    this.tone("sine", 1320, 1320, 0.25, 0.14);
  }

  dispose() {
    void this.context?.close();
  }
}
