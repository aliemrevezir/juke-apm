import { describe, expect, it } from 'vitest';
import type { MatchSummary } from '../types';
import { MIN_BASELINE_DURATION_SEC, RECORD_HOLD_MS, RecordTracker, baselineFromSummaries, deltaLabel, moodFor } from './motivation';

const sum = (over: Partial<MatchSummary>): MatchSummary => ({
  id: 'x', startedAt: '2026-11-01T00:00:00Z', durationSec: 1500, source: 'auto', champion: 'Ahri', gameMode: 'CLASSIC', result: null, kda: null,
  apmAvg: 150, apmPeak60: 240, eapmAvg: 140, cpsAvg: 2, cpsPeak1: 8, totalActions: 3000, ...over
});

describe('baselineFromSummaries', () => {
  it('ortalama ve en iyi 60 sn APM; kısa ya da boş kayıtlar dışarıda', () => {
    const b = baselineFromSummaries([sum({ apmAvg: 150, apmPeak60: 240 }), sum({ apmAvg: 200, apmPeak60: 300 }), sum({ durationSec: MIN_BASELINE_DURATION_SEC - 1, apmAvg: 999, apmPeak60: 999 }), sum({ totalActions: 0, apmAvg: 0, apmPeak60: 0 })]);
    expect(b).toEqual({ games: 2, apmAvg: 175, apmBest: 300 });
  });
  it('maç yoksa taban yok', () => {
    expect(baselineFromSummaries([])).toEqual({ games: 0, apmAvg: 0, apmBest: 0 });
  });
});

describe('moodFor / deltaLabel', () => {
  const b = { games: 3, apmAvg: 175, apmBest: 300 };
  it('ortalamanın üstünde → above, altında/eşit → neutral', () => {
    expect(moodFor(180, 120, b)).toBe('above');
    expect(moodFor(175, 120, b)).toBe('neutral');
    expect(moodFor(100, 120, b)).toBe('neutral');
  });
  it('ilk 60 sn ya da taban yokken nötr, etiket yok', () => {
    expect(moodFor(400, 30, b)).toBe('neutral');
    expect(moodFor(400, 120, { games: 0, apmAvg: 0, apmBest: 0 })).toBe('neutral');
    expect(deltaLabel(400, 30, b)).toBeNull();
    expect(deltaLabel(400, 120, { games: 0, apmAvg: 0, apmBest: 0 })).toBeNull();
  });
  it('fark yüzdesi', () => {
    expect(deltaLabel(210, 120, b)).toBe('+20%');
    expect(deltaLabel(140, 120, b)).toBe('-20%');
    expect(deltaLabel(175, 120, b)).toBe('+0%');
  });
});

describe('RecordTracker', () => {
  const b = { games: 3, apmAvg: 175, apmBest: 300 };

  it('rekor geçilince Zirve! gösterir, hold süresi boyunca kalır, sonra söner', () => {
    const t = new RecordTracker(b);
    expect(t.update(290, 120, 0)).toEqual({ best: 300, show: false, isNew: false });
    expect(t.update(305, 121, 1000)).toEqual({ best: 305, show: true, isNew: true });
    expect(t.update(300, 122, 1000 + RECORD_HOLD_MS)).toEqual({ best: 305, show: true, isNew: false });
    expect(t.update(300, 123, 1000 + RECORD_HOLD_MS + 1).show).toBe(false);
  });

  it('tırmanırken her yeni zirve süreyi uzatır', () => {
    const t = new RecordTracker(b);
    t.update(310, 120, 0);
    t.update(320, 121, RECORD_HOLD_MS - 500);
    expect(t.update(315, 122, RECORD_HOLD_MS + 2000).show).toBe(true);
    expect(t.update(315, 123, 2 * RECORD_HOLD_MS).show).toBe(false);
  });

  it('ilk 60 sn içinde rekor sayılmaz; geçmiş yoksa hiç uyarmaz', () => {
    const t = new RecordTracker(b);
    expect(t.update(999, 30, 0).isNew).toBe(false);
    const fresh = new RecordTracker({ games: 0, apmAvg: 0, apmBest: 0 });
    expect(fresh.update(400, 300, 0)).toEqual({ best: 0, show: false, isNew: false });
  });

  it('reset yeni tabanı alır ve gösterimi kapatır', () => {
    const t = new RecordTracker(b);
    t.update(350, 120, 0);
    t.reset({ games: 4, apmAvg: 180, apmBest: 350 });
    expect(t.update(340, 120, 100)).toEqual({ best: 350, show: false, isNew: false });
    expect(t.update(351, 121, 200).isNew).toBe(true);
  });
});
