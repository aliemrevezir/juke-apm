import type { MatchSummary } from '../types';

/**
 * Oyun içi overlay'in "motivasyon" mantığı: saf, test edilebilir.
 * - Taban: Geçmiş'teki maçlardan ortalama APM ve en iyi 60 sn APM (kişisel rekor).
 * - Ruh hali: anlık APM (60 sn) ortalamanın üstündeyse 'above' (yeşil), değilse 'neutral'.
 * - Rekor: anlık APM şimdiye kadarki en iyiyi geçtiği anda "Zirve!" tetiklenir ve HOLD_MS boyunca gösterilir;
 *   değer tırmanmaya devam ederken her yeni zirve süreyi uzatır, sonra söner.
 */
export interface Baseline {
  /** Kaç maçtan hesaplandı (0 ise taban yok) */
  games: number;
  /** Maç ortalamalarının ortalaması */
  apmAvg: number;
  /** Tüm maçlardaki en yüksek 60 sn APM */
  apmBest: number;
}

export type Mood = 'neutral' | 'above';

/** "Zirve!" yazısının bir tetiklemeden sonra ekranda kalma süresi */
export const RECORD_HOLD_MS = 4000;
/** 60 sn penceresi dolmadan APM eksik sayılır; ondan önce karşılaştırma yapılmaz */
export const MIN_ELAPSED_SEC = 60;
/** Tabana yalnızca en az bu kadar süren maçlar girer (yarıda kesilen kayıtlar ortalamayı çarpıtmasın) */
export const MIN_BASELINE_DURATION_SEC = 5 * 60;

export function baselineFromSummaries(list: MatchSummary[]): Baseline {
  const usable = list.filter((m) => m.durationSec >= MIN_BASELINE_DURATION_SEC && m.totalActions > 0);
  if (usable.length === 0) return { games: 0, apmAvg: 0, apmBest: 0 };
  const apmAvg = usable.reduce((a, m) => a + m.apmAvg, 0) / usable.length;
  const apmBest = Math.max(...usable.map((m) => m.apmPeak60));
  return { games: usable.length, apmAvg: Math.round(apmAvg * 10) / 10, apmBest };
}

export function moodFor(apm60: number, elapsedSec: number, baseline: Baseline): Mood {
  if (baseline.games === 0 || elapsedSec < MIN_ELAPSED_SEC) return 'neutral';
  return apm60 > baseline.apmAvg ? 'above' : 'neutral';
}

export interface RecordState {
  /** Şu ana kadarki en iyi 60 sn APM (geçmiş + bu oturum) */
  best: number;
  /** "Zirve!" şu an gösterilmeli mi */
  show: boolean;
  /** Bu güncellemede yeni rekor kırıldı mı */
  isNew: boolean;
}

/** Rekor takipçisi: oturum başına bir tane; maç değişince reset(baseline) çağrılır. */
export class RecordTracker {
  private best = 0;
  private lastTriggerAt = -Infinity;
  private armed = false;

  constructor(
    baseline: Baseline,
    private readonly holdMs = RECORD_HOLD_MS
  ) {
    this.reset(baseline);
  }

  /** Yeni maç/oturum: tabanı yeniden al. Taban yoksa (ilk maç) kıyaslanacak rekor yok, uyarı verilmez. */
  reset(baseline: Baseline): void {
    this.best = baseline.apmBest;
    this.armed = baseline.games > 0 && baseline.apmBest > 0;
    this.lastTriggerAt = -Infinity;
  }

  update(apm60: number, elapsedSec: number, nowMs: number): RecordState {
    let isNew = false;
    if (this.armed && elapsedSec >= MIN_ELAPSED_SEC && apm60 > this.best) {
      this.best = apm60;
      this.lastTriggerAt = nowMs;
      isNew = true;
    }
    return { best: this.best, show: nowMs - this.lastTriggerAt <= this.holdMs, isNew };
  }
}

/** Ortalamaya göre fark metni: "+12%" / "-8%" / null (taban yok ya da erken) */
export function deltaLabel(apm60: number, elapsedSec: number, baseline: Baseline): string | null {
  if (baseline.games === 0 || baseline.apmAvg <= 0 || elapsedSec < MIN_ELAPSED_SEC) return null;
  const pct = Math.round(((apm60 - baseline.apmAvg) / baseline.apmAvg) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}
