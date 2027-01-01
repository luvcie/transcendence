// Use the run clock so pausing freezes the sample window as well as the game.
export function createMarathonPps() {
  const locks: number[] = [];
  let previous = 0;
  let nextUpdate = 0;
  let text = "0.00";
  return {
    reset() {
      locks.length = previous = nextUpdate = 0;
      text = "0.00";
    },
    read(pieces: number, elapsedMs: number) {
      if (pieces === previous && elapsedMs < nextUpdate) return text;
      for (; previous < pieces; previous++) locks.push(elapsedMs);
      while (locks.length && locks[0] <= elapsedMs - 5000) locks.shift();
      // Avoid an opening spike when the first input is a hard drop.
      text = (locks.length * 1000 / Math.max(1000, Math.min(5000, elapsedMs))).toFixed(2);
      nextUpdate = elapsedMs + 100;
      return text;
    },
  };
}
