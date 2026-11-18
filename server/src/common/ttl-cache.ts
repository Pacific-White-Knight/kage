/** Small in-memory cache: entries expire after `ttlMs`; the oldest go once there are more than `max`. */
export class TtlCache<K, V> {
  private readonly rows = new Map<K, { at: number; value: V }>();

  constructor(private readonly ttlMs: number, private readonly max: number) {}

  get(key: K): V | undefined {
    const hit = this.rows.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at >= this.ttlMs) {
      this.rows.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: K, value: V) {
    this.rows.delete(key);
    this.rows.set(key, { at: Date.now(), value });
    while (this.rows.size > this.max) this.rows.delete(this.rows.keys().next().value as K);
  }

  /** Cached value, or the loader's (cached on success; a failure isn't cached). */
  async through(key: K, load: () => Promise<V>): Promise<V> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const value = await load();
    this.set(key, value);
    return value;
  }
}
