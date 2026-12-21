// 2: what Bun's own thread pool ran at once on our 1-vCPU machine. Bun sizes that pool by the CPU count, so
// the memory hashes take (19 MiB each) depended on the machine: now it is at most 2 × 19 MiB on any of them.
const SLOTS = 2;
// 32 waiting: about a second of hashing on one CPU. A flood gets a quick 503 instead of making everyone wait.
const QUEUE = 32;

// Every slot and every place in the queue is taken. The auth routes answer 503 SERVER_BUSY.
export class ServerBusyError extends Error {}

// Lets a limited number of password hashes run at once; the next ones wait their turn, in order of arrival.
export class HashGate {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly slots = SLOTS, private readonly queue = QUEUE) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running < this.slots) this.running++;
    else if (this.waiting.length < this.queue) await new Promise<void>(resolve => this.waiting.push(resolve));
    else throw new ServerBusyError();
    try {
      return await work();
    } finally {
      // The slot goes straight to the next in line, so a request arriving right now cannot cut in.
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
