/**
 * A map that holds at most `capacity` keys, dropping the one used longest ago.
 *
 * Layer: ingest, utils. The keys come from request addresses, so the size must have a bound.
 */
export class LruMap<V> {
  private readonly entries = new Map<string, V>()

  constructor(private readonly capacity: number) {}

  get(key: string): V | undefined {
    const value = this.entries.get(key)
    if (value !== undefined) this.set(key, value)
    return value
  }

  set(key: string, value: V): void {
    this.entries.delete(key)
    for (const oldest of this.entries.keys()) {
      if (this.entries.size < this.capacity) break
      this.entries.delete(oldest)
    }
    this.entries.set(key, value)
  }
}
