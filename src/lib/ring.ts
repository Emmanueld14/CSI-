export class PacketRing<T> {
  private buf: (T | undefined)[]
  private head = 0
  private size = 0

  constructor(readonly capacity: number) {
    this.buf = new Array(capacity)
  }

  push(item: T) {
    this.buf[this.head] = item
    this.head = (this.head + 1) % this.capacity
    if (this.size < this.capacity) this.size++
  }

  get count() {
    return this.size
  }

  clear() {
    this.buf = new Array(this.capacity)
    this.head = 0
    this.size = 0
  }

  /** Oldest-first copy of the last `n` items into `out`. */
  copyLast(n: number, out: T[]): number {
    const k = Math.min(n, this.size)
    const start = (this.head - k + this.capacity) % this.capacity
    out.length = k
    for (let i = 0; i < k; i++) {
      out[i] = this.buf[(start + i) % this.capacity] as T
    }
    return k
  }
}
