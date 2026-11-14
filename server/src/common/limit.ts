export const sleep = (ms: number) => new Promise<void>((resolve) => {
  setTimeout(resolve, ms);
});

export class Limit {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.enter();
    try {
      return await work();
    } finally {
      this.leave();
    }
  }

  private enter(): Promise<void> {
    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private leave() {
    this.active -= 1;
    const next = this.queue.shift();
    if (next) next();
  }
}

/**
 * Like Limit, but each run takes `weight` out of a shared `capacity` (and one of `maxCount`
 * places). First come, first served: a heavy run at the head of the queue is not overtaken by
 * light ones. A run heavier than the capacity still gets in, alone.
 */
export class WeightedLimit {
  private used = 0;
  private count = 0;
  private readonly queue: Array<{ weight: number; start: () => void }> = [];

  constructor(private readonly capacity: number, private readonly maxCount: number) {}

  async run<T>(weight: number, work: () => Promise<T>): Promise<T> {
    const w = Math.min(this.capacity, Math.max(0, weight));
    await this.enter(w);
    try {
      return await work();
    } finally {
      this.used -= w;
      this.count -= 1;
      this.drain();
    }
  }

  private fits(weight: number) {
    return this.count === 0 || (this.count < this.maxCount && this.used + weight <= this.capacity + 1e-9);
  }

  private enter(weight: number): Promise<void> {
    if (!this.queue.length && this.fits(weight)) {
      this.used += weight;
      this.count += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push({
        weight,
        start: () => {
          this.used += weight;
          this.count += 1;
          resolve();
        },
      });
    });
  }

  private drain() {
    while (this.queue.length && this.fits(this.queue[0].weight)) this.queue.shift()!.start();
  }
}

export const mapPool = async <T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const limit = new Limit(Math.max(1, concurrency));
  return Promise.all(items.map((item, index) => limit.run(() => worker(item, index))));
};
