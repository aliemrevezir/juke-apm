import { t } from '../i18n';
import type { GameEvent, MatchRecord, MatchSummary } from '../types';
import { LOL_KEY_ORDER } from '../keymap';
import { round1, round2 } from './engine';

export function toSummary(m: MatchRecord): MatchSummary {
  return {
    id: m.id,
    startedAt: m.startedAt,
    durationSec: m.durationSec,
    source: m.source,
    champion: m.game?.champion || null,
    gameMode: m.game?.gameMode ?? null,
    result: m.game?.result ?? null,
    kda: m.game ? `${m.game.kills}/${m.game.deaths}/${m.game.assists}` : null,
    apmAvg: m.apm.avg,
    apmPeak60: m.apm.peak60,
    eapmAvg: m.apm.effAvg ?? m.apm.avg,
    cpsAvg: m.cps.avg,
    cpsPeak1: m.cps.peak1,
    totalActions: m.totals.actions
  };
}

export interface MinutePoint {
  minute: number;
  apm: number;
  cps: number;
  clicks: number;
}

/** Saniyelik bucket'ları dakikalık seriye indirger (son eksik dakika oransal ölçeklenir). */
export function perMinuteSeries(m: Pick<MatchRecord, 'perSecondActions' | 'perSecondClicks'>): MinutePoint[] {
  const out: MinutePoint[] = [];
  const n = m.perSecondActions.length;
  for (let start = 0; start < n; start += 60) {
    const end = Math.min(start + 60, n);
    const secs = end - start;
    let actions = 0;
    let clicks = 0;
    for (let i = start; i < end; i++) {
      actions += m.perSecondActions[i] ?? 0;
      clicks += m.perSecondClicks[i] ?? 0;
    }
    out.push({
      minute: start / 60 + 1,
      apm: Math.round((actions / secs) * 60),
      cps: round2(clicks / secs),
      clicks
    });
  }
  return out;
}

/** Kayan 60 sn APM serisi, her `stepSec` saniyede bir nokta (grafik için). */
export function rollingApmSeries(perSecondActions: number[], stepSec = 5): Array<{ t: number; apm: number }> {
  const out: Array<{ t: number; apm: number }> = [];
  let sum = 0;
  for (let i = 0; i < perSecondActions.length; i++) {
    sum += perSecondActions[i];
    if (i >= 60) sum -= perSecondActions[i - 60];
    if (i % stepSec === 0 || i === perSecondActions.length - 1) {
      const window = Math.min(i + 1, 60);
      out.push({ t: i, apm: Math.round((sum / window) * 60) });
    }
  }
  return out;
}

export interface KeyShare {
  key: string;
  count: number;
  pct: number;
}

/** Tuş dağılımı: LoL sırasına göre önce önemli tuşlar, sonra sayıya göre kalanlar. */
export function keyDistribution(keyCounts: Record<string, number>, limit = 20): KeyShare[] {
  const total = Object.values(keyCounts).reduce((a, b) => a + b, 0) || 1;
  const entries = Object.entries(keyCounts).sort((a, b) => b[1] - a[1]).slice(0, limit);
  return entries.map(([key, count]) => ({ key, count, pct: round1((count / total) * 100) }));
}

/** Sabit LoL tuş sırası ile dağılım (0 olanlar dahil), klavye görünümü için */
export function lolKeyGrid(keyCounts: Record<string, number>): KeyShare[] {
  const total = Object.values(keyCounts).reduce((a, b) => a + b, 0) || 1;
  return LOL_KEY_ORDER.map((key) => {
    const count = keyCounts[key] ?? 0;
    return { key, count, pct: round1((count / total) * 100) };
  });
}

export interface ChampionAgg {
  champion: string;
  games: number;
  apmAvg: number;
  cpsAvg: number;
  wins: number;
  losses: number;
}

export function aggregateByChampion(list: MatchSummary[]): ChampionAgg[] {
  const map = new Map<string, ChampionAgg & { apmSum: number; cpsSum: number }>();
  for (const m of list) {
    const champ = m.champion ?? (m.source === 'manual' ? t('champ.manual') : t('champ.unknown'));
    const a = map.get(champ) ?? { champion: champ, games: 0, apmAvg: 0, cpsAvg: 0, wins: 0, losses: 0, apmSum: 0, cpsSum: 0 };
    a.games++;
    a.apmSum += m.apmAvg;
    a.cpsSum += m.cpsAvg;
    if (m.result === 'Win') a.wins++;
    if (m.result === 'Lose') a.losses++;
    map.set(champ, a);
  }
  return [...map.values()]
    .map((a) => ({ champion: a.champion, games: a.games, apmAvg: round1(a.apmSum / a.games), cpsAvg: round2(a.cpsSum / a.games), wins: a.wins, losses: a.losses }))
    .sort((x, y) => y.games - x.games || y.apmAvg - x.apmAvg);
}

export interface DayPoint {
  day: string;
  games: number;
  apmAvg: number;
  cpsAvg: number;
}

/** Güne göre trend (yerel tarih, YYYY-MM-DD) */
export function trendByDay(list: MatchSummary[]): DayPoint[] {
  const map = new Map<string, { games: number; apmSum: number; cpsSum: number }>();
  for (const m of list) {
    const d = new Date(m.startedAt);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const a = map.get(day) ?? { games: 0, apmSum: 0, cpsSum: 0 };
    a.games++;
    a.apmSum += m.apmAvg;
    a.cpsSum += m.cpsAvg;
    map.set(day, a);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, a]) => ({ day, games: a.games, apmAvg: round1(a.apmSum / a.games), cpsAvg: round2(a.cpsSum / a.games) }));
}

export interface OverallStats {
  games: number;
  totalMinutes: number;
  apmAvg: number;
  apmBest: number;
  cpsAvg: number;
  cpsBest: number;
  winRate: number | null;
}

export function overall(list: MatchSummary[]): OverallStats {
  if (list.length === 0) return { games: 0, totalMinutes: 0, apmAvg: 0, apmBest: 0, cpsAvg: 0, cpsBest: 0, winRate: null };
  const decided = list.filter((m) => m.result);
  const wins = decided.filter((m) => m.result === 'Win').length;
  return {
    games: list.length,
    totalMinutes: Math.round(list.reduce((a, m) => a + m.durationSec, 0) / 60),
    apmAvg: round1(list.reduce((a, m) => a + m.apmAvg, 0) / list.length),
    apmBest: Math.max(...list.map((m) => m.apmPeak60)),
    cpsAvg: round2(list.reduce((a, m) => a + m.cpsAvg, 0) / list.length),
    cpsBest: Math.max(...list.map((m) => m.cpsPeak1)),
    winRate: decided.length ? round1((wins / decided.length) * 100) : null
  };
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

export interface PeriodStat {
  label: string;
  fromSec: number;
  toSec: number;
  apm: number;
  cps: number;
}

/**
 * Maç dönemleri: 12 dk ve üzeri maçta "ilk 5 dk / orta / son 5 dk", daha kısa maçta üç eşit dilim.
 */
export function periodStats(m: Pick<MatchRecord, 'perSecondActions' | 'perSecondClicks'>): PeriodStat[] {
  const n = m.perSecondActions.length;
  if (n === 0) return [];
  const slice = (label: string, from: number, to: number): PeriodStat => {
    const secs = Math.max(1, to - from);
    let a = 0;
    let c = 0;
    for (let i = from; i < to; i++) {
      a += m.perSecondActions[i] ?? 0;
      c += m.perSecondClicks[i] ?? 0;
    }
    return { label, fromSec: from, toSec: to, apm: Math.round((a / secs) * 60), cps: round2(c / secs) };
  };
  if (n >= 12 * 60) return [slice(t('period.first5'), 0, 300), slice(t('period.mid'), 300, n - 300), slice(t('period.last5'), n - 300, n)];
  const third = Math.floor(n / 3);
  return [slice(t('period.start'), 0, third), slice(t('period.middle'), third, 2 * third), slice(t('period.end'), 2 * third, n)];
}

export interface Marker {
  /** Oturum saniyesi */
  t: number;
  kind: GameEvent['kind'];
}

/** Oyun içi olayları oturum saniyesine çevirir; oturum aralığı dışındakiler atılır. */
export function eventMarkers(m: Pick<MatchRecord, 'game' | 'gameTimeAtStart' | 'durationSec'>): Marker[] {
  const events = m.game?.events ?? [];
  const offset = m.gameTimeAtStart ?? 0;
  return events
    .filter((e) => e.kind === 'kill' || e.kind === 'death' || e.kind === 'assist' || e.kind === 'objective' || e.kind === 'turret')
    .map((e) => ({ t: Math.round(e.t - offset), kind: e.kind }))
    .filter((e) => e.t >= 0 && e.t <= m.durationSec);
}
