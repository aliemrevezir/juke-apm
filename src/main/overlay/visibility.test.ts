import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDE_GRACE_MS, VisibilityGate, shouldShowOverlay } from './visibility';

describe('shouldShowOverlay', () => {
  const base = { enabled: true, running: true, focusKnown: true, focusIsLoL: true };
  it('ayar açık, oyun akıyor, LoL önde → görünür', () => {
    expect(shouldShowOverlay(base)).toBe(true);
  });
  it('ayar kapalı ya da oyun akmıyor (yükleme ekranı, maç yok) → gizli', () => {
    expect(shouldShowOverlay({ ...base, enabled: false })).toBe(false);
    expect(shouldShowOverlay({ ...base, running: false })).toBe(false);
  });
  it('alt-tab ile başka uygulama öndeyse gizli; ön plan bilinmiyorsa engel değil', () => {
    expect(shouldShowOverlay({ ...base, focusIsLoL: false })).toBe(false);
    expect(shouldShowOverlay({ ...base, focusKnown: false, focusIsLoL: false })).toBe(true);
  });
});

describe('VisibilityGate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const calls: boolean[] = [];
    return { gate: new VisibilityGate((v) => calls.push(v)), calls };
  };

  it('göster hemen uygulanır', () => {
    const { gate, calls } = make();
    gate.set(true);
    expect(calls).toEqual([true]);
  });

  it('kısa odak kaybı titretmez: bekleme içinde geri gelirse gizlenmez', () => {
    const { gate, calls } = make();
    gate.set(true);
    gate.set(false);
    vi.advanceTimersByTime(HIDE_GRACE_MS - 100);
    gate.set(true);
    vi.advanceTimersByTime(HIDE_GRACE_MS * 2);
    expect(calls).toEqual([true, true]);
  });

  it('odak gerçekten gittiyse bekleme sonunda bir kez gizler', () => {
    const { gate, calls } = make();
    gate.set(true);
    gate.set(false);
    gate.set(false);
    vi.advanceTimersByTime(HIDE_GRACE_MS);
    expect(calls).toEqual([true, false]);
  });

  it('immediate (ayar kapandı, maç bitti) beklemeden gizler ve bekleyeni iptal eder', () => {
    const { gate, calls } = make();
    gate.set(true);
    gate.set(false);
    gate.set(false, true);
    vi.advanceTimersByTime(HIDE_GRACE_MS * 2);
    expect(calls).toEqual([true, false]);
  });
});
