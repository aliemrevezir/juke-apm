/**
 * Zaman damgalarını tutan kayan pencere sayacı.
 * push(t) ile olay ekle, count(now, windowMs) ile son windowMs içindeki olay sayısını al.
 * Bellek sınırlı kalsın diye maxWindowMs'den eski damgalar budanır.
 */
export class RollingCounter {
  private times: number[] = [];
  private head = 0;

  constructor(private readonly maxWindowMs: number) {}

  push(t: number): void {
    this.times.push(t);
    this.prune(t);
  }

  /** [now - windowMs, now] aralığındaki olay sayısı */
  count(now: number, windowMs: number): number {
    this.prune(now);
    const from = now - windowMs;
    let n = 0;
    for (let i = this.times.length - 1; i >= this.head; i--) {
      if (this.times[i] > from) n++;
      else break;
    }
    return n;
  }

  size(): number {
    return this.times.length - this.head;
  }

  reset(): void {
    this.times = [];
    this.head = 0;
  }

  private prune(now: number): void {
    const cutoff = now - this.maxWindowMs;
    while (this.head < this.times.length && this.times[this.head] <= cutoff) this.head++;
    if (this.head > 1024 && this.head > this.times.length / 2) {
      this.times = this.times.slice(this.head);
      this.head = 0;
    }
  }
}
