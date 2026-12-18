import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../log', () => ({ log: () => undefined }));

import { MatchStore, SettingsStore } from './store';
import type { MatchRecord } from '@shared/types';

const rec = (id: string, startedAt: string): MatchRecord => ({
  id,
  startedAt,
  endedAt: startedAt,
  durationSec: 100,
  source: 'auto',
  game: null,
  gameTimeAtStart: null,
  totals: { actions: 10, keys: 5, clicks: 5, effective: 9 },
  clicks: { left: 1, right: 4, middle: 0, other: 0 },
  apm: { avg: 6, peak60: 10, peak10: 12, effAvg: 5, effPeak60: 9 },
  cps: { avg: 0.05, peak1: 2, peak5: 1 },
  perSecondActions: [1, 2],
  perSecondClicks: [0, 1],
  keyCounts: { Q: 5 },
  appVersion: 't'
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'lolapm-'));
  return d;
}

describe('MatchStore', () => {
  it('kaydet / listele / oku / sil', () => {
    const dir = tmp();
    const s = new MatchStore(dir);
    s.save(rec('a', '2026-11-04T01:00:00.000Z'));
    s.save(rec('b', '2026-11-04T02:00:00.000Z'));
    expect(s.list().map((m) => m.id)).toEqual(['b', 'a']); // yeni önce
    expect(s.get('a')?.keyCounts).toEqual({ Q: 5 });
    expect(s.get('../etc')).toBeNull();
    expect(s.remove('a')).toBe(true);
    expect(s.list().map((m) => m.id)).toEqual(['b']);
    // Yeni örnek aynı klasörden index'i okur
    expect(new MatchStore(dir).list().map((m) => m.id)).toEqual(['b']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('index eksik veya bozuksa klasörden yeniden kurulur', () => {
    const dir = tmp();
    const s = new MatchStore(dir);
    s.save(rec('a', '2026-11-04T01:00:00.000Z'));
    writeFileSync(join(dir, 'matches', 'index.json'), '{bozuk');
    writeFileSync(join(dir, 'matches', 'c.json'), JSON.stringify(rec('c', '2026-11-04T03:00:00.000Z')));
    writeFileSync(join(dir, 'matches', 'd.json'), 'bozuk json');
    const s2 = new MatchStore(dir);
    expect(s2.list().map((m) => m.id)).toEqual(['c', 'a']);
    expect(readdirSync(join(dir, 'matches')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('SettingsStore', () => {
  it('varsayılanlar, güncelleme ve kalıcılık', () => {
    const dir = tmp();
    const s = new SettingsStore(dir);
    expect(s.get().autoRecord).toBe(true);
    s.update({ minSessionSec: 5, countModifiers: true });
    const s2 = new SettingsStore(dir);
    expect(s2.get()).toMatchObject({ minSessionSec: 5, countModifiers: true, autoRecord: true });
    rmSync(dir, { recursive: true, force: true });
  });
});
