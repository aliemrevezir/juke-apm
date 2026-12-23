import type { ClickCounts, LiveStats, MatchRecord, GameInfo } from '../types';
import { RollingCounter } from './rolling';
import { isModifier, keyLabel, mouseButtonLabel } from '../keymap';

export interface EngineOptions {
  countModifiers: boolean;
}

/** Aynı giriş bu süre içinde tekrarlanırsa "etkili" sayılmaz (EAPM) */
export const EAPM_REPEAT_MS = 100;

export interface SessionResult {
  startedAt: number;
  endedAt: number;
  durationSec: number;
  totals: MatchRecord['totals'];
  clicks: ClickCounts;
  apm: MatchRecord['apm'];
  cps: MatchRecord['cps'];
  perSecondActions: number[];
  perSecondClicks: number[];
  keyCounts: Record<string, number>;
}

const emptyClicks = (): ClickCounts => ({ left: 0, right: 0, middle: 0, other: 0 });

/**
 * APM / CPS motoru. Saf TS. Uygulama Rust ikizini kullanır (src-tauri/src/engine.rs); bu sürüm sahte veride çalışır ve ikizin doğru saydığını test eder.
 * - Aksiyon = tuş basışı (otomatik tekrar hariç) + fare tıklaması (mousedown).
 * - Kayıt yokken yalnızca kayan pencereler çalışır (Canlı önizleme).
 * - Kayıt sürerken saniyelik bucket'lar, tuş sayıları ve zirveler tutulur.
 */
export class MetricsEngine {
  private readonly actions = new RollingCounter(60_000);
  private readonly effective = new RollingCounter(60_000);
  private readonly clicks = new RollingCounter(60_000);
  private lastInput: { id: string; t: number } | null = null;
  private readonly downKeys = new Set<number>();

  private recording = false;
  private source: 'auto' | 'manual' | null = null;
  private startT = 0;
  private lastT = 0;

  private perSecondActions: number[] = [];
  private perSecondClicks: number[] = [];
  private keyCounts: Record<string, number> = {};
  private clickCounts: ClickCounts = emptyClicks();
  private totalActions = 0;
  private totalEffective = 0;
  private totalKeys = 0;
  private totalClicks = 0;
  private peakApm60 = 0;
  private peakEapm60 = 0;
  private peakApm10 = 0;
  private peakCps1 = 0;
  private peakCps5 = 0;

  constructor(private opts: EngineOptions = { countModifiers: false }) {}

  setOptions(opts: Partial<EngineOptions>): void {
    this.opts = { ...this.opts, ...opts };
  }

  isRecording(): boolean {
    return this.recording;
  }

  /** @returns aksiyon sayıldı mı */
  keyDown(code: number, t: number): boolean {
    if (this.downKeys.has(code)) return false; // otomatik tekrar
    this.downKeys.add(code);
    if (!this.opts.countModifiers && isModifier(code)) return false;
    this.pushAction(t, false, `k${code}`);
    if (this.recording) {
      const label = keyLabel(code);
      this.keyCounts[label] = (this.keyCounts[label] ?? 0) + 1;
      this.totalKeys++;
    }
    return true;
  }

  keyUp(code: number): void {
    this.downKeys.delete(code);
  }

  mouseDown(button: number, t: number): void {
    this.pushAction(t, true, `m${button}`);
    if (this.recording) {
      this.clickCounts[mouseButtonLabel(button)]++;
      this.totalClicks++;
      const cps1 = this.clicks.count(t, 1_000);
      if (cps1 > this.peakCps1) this.peakCps1 = cps1;
    }
  }

  /** Odak kaybı vb. durumlarda basılı tuş takibini sıfırla */
  releaseAllKeys(): void {
    this.downKeys.clear();
  }

  startSession(t: number, source: 'auto' | 'manual'): void {
    this.recording = true;
    this.source = source;
    this.startT = t;
    this.lastT = t;
    this.perSecondActions = [];
    this.perSecondClicks = [];
    this.keyCounts = {};
    this.clickCounts = emptyClicks();
    this.totalActions = 0;
    this.totalEffective = 0;
    this.totalKeys = 0;
    this.totalClicks = 0;
    this.peakApm60 = 0;
    this.peakEapm60 = 0;
    this.peakApm10 = 0;
    this.peakCps1 = 0;
    this.peakCps5 = 0;
  }

  stopSession(t: number): SessionResult {
    this.tick(t);
    const durationSec = Math.max(0, (t - this.startT) / 1000);
    // Bitiş zamanı geriye çekilmiş olabilir (API düştüğünde son başarılı yoklama): fazlasını kırp
    const len = Math.max(0, Math.ceil(durationSec));
    this.ensureBuckets(len - 1);
    this.perSecondActions.length = len;
    this.perSecondClicks.length = len;
    const result: SessionResult = {
      startedAt: this.startT,
      endedAt: t,
      durationSec: round1(durationSec),
      totals: { actions: this.totalActions, keys: this.totalKeys, clicks: this.totalClicks, effective: this.totalEffective },
      clicks: { ...this.clickCounts },
      apm: {
        avg: round1(durationSec > 0 ? (this.totalActions / durationSec) * 60 : 0),
        peak60: this.peakApm60,
        peak10: this.peakApm10,
        effAvg: round1(durationSec > 0 ? (this.totalEffective / durationSec) * 60 : 0),
        effPeak60: this.peakEapm60
      },
      cps: {
        avg: round2(durationSec > 0 ? this.totalClicks / durationSec : 0),
        peak1: this.peakCps1,
        peak5: round2(this.peakCps5)
      },
      perSecondActions: this.perSecondActions.slice(),
      perSecondClicks: this.perSecondClicks.slice(),
      keyCounts: { ...this.keyCounts }
    };
    this.recording = false;
    this.source = null;
    return result;
  }

  /** Periyodik çağrılır (örn. 250 ms); zirveleri günceller ve anlık istatistik döner */
  tick(now: number): LiveStats {
    const apm60 = this.actions.count(now, 60_000);
    const eapm60 = this.effective.count(now, 60_000);
    const apm10 = this.actions.count(now, 10_000) * 6;
    const cps1 = this.clicks.count(now, 1_000);
    const cps5 = this.clicks.count(now, 5_000) / 5;
    let elapsedSec = 0;
    let apmAvg = 0;
    let eapmAvg = 0;
    let cpsAvg = 0;
    if (this.recording) {
      elapsedSec = Math.max(0, (now - this.startT) / 1000);
      // İlk dakikada kısa pencereler şişmesin: ortalama için en az 1 dk say
      const minutes = Math.max(elapsedSec, 1) / 60;
      apmAvg = this.totalActions / minutes;
      eapmAvg = this.totalEffective / minutes;
      cpsAvg = this.totalClicks / Math.max(elapsedSec, 1);
      // 60s zirvesi: ilk 60 sn içinde pencere dolu değil; yine de en yüksek görülen değer anlamlı
      if (apm60 > this.peakApm60) this.peakApm60 = apm60;
      if (eapm60 > this.peakEapm60) this.peakEapm60 = eapm60;
      if (apm10 > this.peakApm10) this.peakApm10 = apm10;
      if (cps1 > this.peakCps1) this.peakCps1 = cps1;
      if (cps5 > this.peakCps5) this.peakCps5 = cps5;
      this.lastT = now;
    }
    return {
      recording: this.recording,
      recordingSource: this.source,
      elapsedSec: Math.floor(elapsedSec),
      apm10,
      apm60,
      eapm60,
      eapmAvg: round1(eapmAvg),
      apmAvg: round1(apmAvg),
      apmPeak60: this.peakApm60,
      apmPeak10: this.peakApm10,
      cps1,
      cps5: round2(cps5),
      cpsAvg: round2(cpsAvg),
      cpsPeak1: this.peakCps1,
      cpsPeak5: round2(this.peakCps5),
      totalActions: this.totalActions,
      totalKeys: this.totalKeys,
      totalClicks: this.totalClicks,
      clicks: { ...this.clickCounts }
    };
  }

  private pushAction(t: number, isClick: boolean, id: string): void {
    this.actions.push(t);
    if (isClick) this.clicks.push(t);
    const isEffective = !(this.lastInput && this.lastInput.id === id && t - this.lastInput.t < EAPM_REPEAT_MS);
    this.lastInput = { id, t };
    if (isEffective) this.effective.push(t);
    if (!this.recording) return;
    this.totalActions++;
    if (isEffective) this.totalEffective++;
    const idx = Math.max(0, Math.floor((t - this.startT) / 1000));
    this.ensureBuckets(idx);
    this.perSecondActions[idx]++;
    if (isClick) this.perSecondClicks[idx]++;
  }

  private ensureBuckets(idx: number): void {
    while (this.perSecondActions.length <= idx) {
      this.perSecondActions.push(0);
      this.perSecondClicks.push(0);
    }
  }
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** SessionResult + oyun bilgisinden kalıcı MatchRecord üret */
export function toMatchRecord(r: SessionResult, source: 'auto' | 'manual', game: GameInfo | null, appVersion: string, gameTimeAtStart: number | null = null): MatchRecord {
  const started = new Date(r.startedAt);
  const id = `${started.toISOString().replace(/[:.]/g, '-')}-${source}`;
  return {
    id,
    startedAt: started.toISOString(),
    endedAt: new Date(r.endedAt).toISOString(),
    durationSec: r.durationSec,
    source,
    game,
    gameTimeAtStart,
    totals: r.totals,
    clicks: r.clicks,
    apm: r.apm,
    cps: r.cps,
    perSecondActions: r.perSecondActions,
    perSecondClicks: r.perSecondClicks,
    keyCounts: r.keyCounts,
    appVersion,
    ...(game?.result ? { resultSource: 'live-client' as const } : {})
  };
}
