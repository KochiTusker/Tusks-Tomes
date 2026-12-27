/** Storage on a Map, recording which keys the engine touched. */
export class MemoryStorage {
  private items = new Map<string, string>()
  readonly touched = new Set<string>()
  get length(): number {
    return this.items.size
  }
  key(i: number): string | null {
    return [...this.items.keys()][i] ?? null
  }
  getItem(k: string): string | null {
    this.touched.add(k)
    return this.items.get(k) ?? null
  }
  setItem(k: string, v: string): void {
    this.touched.add(k)
    this.items.set(k, String(v))
  }
  removeItem(k: string): void {
    this.touched.add(k)
    this.items.delete(k)
  }
  clear(): void {
    this.items.clear()
  }
}
