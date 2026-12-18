import { describe, expect, it } from 'vitest';
import { RollingCounter } from './rolling';

describe('RollingCounter', () => {
  it('pencere dışındakileri saymaz ve budar', () => {
    const c = new RollingCounter(60_000);
    for (let i = 0; i < 100; i++) c.push(i * 1000);
    expect(c.count(99_000, 10_000)).toBe(10); // 90..99 → (89_000, 99_000]
    expect(c.count(99_000, 60_000)).toBe(60);
    expect(c.size()).toBe(60); // 60 sn'den eskiler budandı (<= 39_000)
    c.reset();
    expect(c.count(99_000, 60_000)).toBe(0);
  });

  it('çok sayıda olayda bellek sıkıştırması çalışır', () => {
    const c = new RollingCounter(1000);
    for (let i = 0; i < 10_000; i++) c.push(i);
    expect(c.count(9_999, 1000)).toBe(1000);
    expect(c.size()).toBe(1000);
  });
});
