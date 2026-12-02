export class SprintCountdown {
  private start: number | null = null;

  begin(now: number): void { this.start = now; }
  cancel(): void { this.start = null; }

  restartOnFault(faults: number, restart: () => void, now: () => number): boolean {
    if (this.active || faults === 0) return false;
    restart();
    this.begin(now());
    return true;
  }

  label(now: number): string | null {
    if (this.start === null) return null;
    const elapsed = Math.max(0, now - this.start);
    if (elapsed < 1000) return "3";
    if (elapsed < 2000) return "2";
    if (elapsed < 3000) return "1";
    if (elapsed < 3250) return "GO";
    this.cancel();
    return null;
  }

  get active(): boolean { return this.start !== null; }
}
