import type { MatchSummary } from '../types';
import { round1 } from './engine';

/**
 * İstatistik ekranının "içgörü" bölümleri: ne zaman kazanıyorsun, APM ile kazanma ilişkisi,
 * üst üste oynama (tilt) ve main şampiyon. Hepsi MatchSummary listesinden, yerel saatle hesaplanır.
 */

/** Bir dilimin güvenilir sayılması için gereken en az sonuçlu maç sayısı */
export const MIN_SAMPLE = 5;

export interface Bucket {
  games: number;
  /** Sonucu bilinen (Win/Lose) maç sayısı */
  decided: number;
  wins: number;
  /** Yüzde, sonucu bilinen maç yoksa null */
  winRate: number | null;
  /** Ortalama APM, maç yoksa null */
  apmAvg: number | null;
  /** decided >= MIN_SAMPLE */
  reliable: boolean;
}

export function bucketOf(list: MatchSummary[]): Bucket {
  let decided = 0;
  let wins = 0;
  let apmSum = 0;
  for (const m of list) {
    apmSum += m.apmAvg;
    if (m.result) decided++;
    if (m.result === 'Win') wins++;
  }
  return {
    games: list.length,
    decided,
    wins,
    winRate: decided ? round1((wins / decided) * 100) : null,
    apmAvg: list.length ? round1(apmSum / list.length) : null,
    reliable: decided >= MIN_SAMPLE
  };
}

export type HourBucket = Bucket & { hour: number };
export type WeekdayBucket = Bucket & { /** 0 = Pazartesi … 6 = Pazar */ weekday: number };

/** 24 saatlik dağılım (yerel saat, maçın başladığı saat). Her saat için bir eleman döner. */
export function byHour(list: MatchSummary[]): HourBucket[] {
  const groups: MatchSummary[][] = Array.from({ length: 24 }, () => []);
  for (const m of list) groups[new Date(m.startedAt).getHours()].push(m);
  return groups.map((g, hour) => ({ hour, ...bucketOf(g) }));
}

/** Haftanın günlerine göre dağılım, Pazartesiden başlar. */
export function byWeekday(list: MatchSummary[]): WeekdayBucket[] {
  const groups: MatchSummary[][] = Array.from({ length: 7 }, () => []);
  for (const m of list) groups[(new Date(m.startedAt).getDay() + 6) % 7].push(m);
  return groups.map((g, weekday) => ({ weekday, ...bucketOf(g) }));
}

export interface HourHighlights {
  /** En çok maç oynanan saat */
  peakHour: number | null;
  /** Güvenilir saatler içinde en yüksek kazanma oranı */
  bestHour: HourBucket | null;
  /** Güvenilir saatler içinde en düşük kazanma oranı (bestHour'dan farklıysa) */
  worstHour: HourBucket | null;
  /** 00:00–05:59 arası toplu dilim */
  lateNight: Bucket;
  /** Hafta sonu (Cumartesi, Pazar) maçlarının yüzdesi */
  weekendShare: number;
}

export function hourHighlights(list: MatchSummary[]): HourHighlights {
  const hours = byHour(list);
  let peakHour: number | null = null;
  for (const h of hours) if (h.games > 0 && (peakHour === null || h.games > hours[peakHour].games)) peakHour = h.hour;
  const rated = hours.filter((h) => h.reliable && h.winRate !== null);
  const byWr = [...rated].sort((a, b) => b.winRate! - a.winRate! || b.decided - a.decided);
  const bestHour = byWr[0] ?? null;
  const worstHour = byWr.length > 1 ? byWr[byWr.length - 1] : null;
  const lateNight = bucketOf(list.filter((m) => new Date(m.startedAt).getHours() < 6));
  const weekend = list.filter((m) => [0, 6].includes(new Date(m.startedAt).getDay())).length;
  return { peakHour, bestHour, worstHour, lateNight, weekendShare: list.length ? Math.round((weekend / list.length) * 100) : 0 };
}

export type ApmBand = Bucket & { min: number; max: number };

/**
 * Maçları kendi APM ortalamasına göre sıralayıp `bands` eşit parçaya böler (çeyrekler).
 * Az maçta boş parça üretmez.
 */
export function apmBands(list: MatchSummary[], bands = 4): ApmBand[] {
  const sorted = [...list].sort((a, b) => a.apmAvg - b.apmAvg);
  const out: ApmBand[] = [];
  for (let i = 0; i < bands; i++) {
    const part = sorted.slice(Math.round((i * sorted.length) / bands), Math.round(((i + 1) * sorted.length) / bands));
    if (part.length === 0) continue;
    out.push({ min: Math.round(part[0].apmAvg), max: Math.round(part[part.length - 1].apmAvg), ...bucketOf(part) });
  }
  return out;
}

export interface WinLossApm {
  win: number | null;
  lose: number | null;
  winGames: number;
  loseGames: number;
}

/** Kazanılan ve kaybedilen maçların ortalama APM'i */
export function winLossApm(list: MatchSummary[]): WinLossApm {
  const w = bucketOf(list.filter((m) => m.result === 'Win'));
  const l = bucketOf(list.filter((m) => m.result === 'Lose'));
  return { win: w.apmAvg, lose: l.apmAvg, winGames: w.games, loseGames: l.games };
}

/**
 * Maçları oturumlara böler: önceki maçın bitişi ile sonrakinin başlangıcı arasında
 * `gapMin` dakikadan uzun ara varsa yeni oturum başlar. Oturumlar ve içleri zamana göre sıralıdır.
 */
export function splitSessions(list: MatchSummary[], gapMin = 45): MatchSummary[][] {
  const sorted = [...list].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const out: MatchSummary[][] = [];
  let prevEnd = -Infinity;
  for (const m of sorted) {
    const start = Date.parse(m.startedAt);
    if (start - prevEnd > gapMin * 60_000 || out.length === 0) out.push([]);
    out[out.length - 1].push(m);
    prevEnd = Math.max(prevEnd, start + m.durationSec * 1000);
  }
  return out;
}

export type SessionPosBucket = Bucket & { /** 1, 2, … maxPos (son eleman "maxPos ve sonrası") */ pos: number };

export interface SessionInsights {
  sessions: number;
  /** Oturum başına ortalama maç */
  avgGames: number;
  positions: SessionPosBucket[];
}

/** Oturum içindeki sıraya göre (1. maç, 2. maç, 3.+ maç) kazanma oranı ve APM */
export function bySessionPosition(list: MatchSummary[], gapMin = 45, maxPos = 3): SessionInsights {
  const sessions = splitSessions(list, gapMin);
  const groups: MatchSummary[][] = Array.from({ length: maxPos }, () => []);
  for (const s of sessions) s.forEach((m, i) => groups[Math.min(i, maxPos - 1)].push(m));
  return {
    sessions: sessions.length,
    avgGames: sessions.length ? round1(list.length / sessions.length) : 0,
    positions: groups.map((g, i) => ({ pos: i + 1, ...bucketOf(g) }))
  };
}

export interface MainPoint {
  /** Şampiyonla kaçıncı maç (1'den başlar) */
  n: number;
  /** O maça kadar biriken kazanma oranı (sonuçlu maç yoksa null) */
  winRate: number | null;
  apm: number;
}

export interface MainChampion {
  champion: string;
  games: number;
  /** Tüm maçlar içindeki payı (%) */
  share: number;
  /** İlk maçın başlangıcı (ISO) */
  since: string;
  winRate: number | null;
  apmAvg: number;
  series: MainPoint[];
  /** APM ortalaması en yüksek maç */
  best: { kda: string | null; apm: number; startedAt: string; result: MatchSummary['result'] };
  /** İlk ve ikinci yarının kazanma oranı (ikisi de güvenilirse), gelişimi söylemek için */
  firstHalfWr: number | null;
  secondHalfWr: number | null;
}

/** En çok oynanan şampiyon (eşitlikte en yeni oynanan). Şampiyonu bilinen maç yoksa null. */
export function mainChampion(list: MatchSummary[]): MainChampion | null {
  const counts = new Map<string, MatchSummary[]>();
  for (const m of list) if (m.champion) counts.set(m.champion, [...(counts.get(m.champion) ?? []), m]);
  if (counts.size === 0) return null;
  const latest = (ms: MatchSummary[]) => Math.max(...ms.map((m) => Date.parse(m.startedAt)));
  const [champion, ms] = [...counts.entries()].sort((a, b) => b[1].length - a[1].length || latest(b[1]) - latest(a[1]))[0];
  const games = [...ms].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));

  let decided = 0;
  let wins = 0;
  const series: MainPoint[] = games.map((m, i) => {
    if (m.result) decided++;
    if (m.result === 'Win') wins++;
    return { n: i + 1, winRate: decided ? round1((wins / decided) * 100) : null, apm: Math.round(m.apmAvg) };
  });
  const best = games.reduce((a, b) => (b.apmAvg > a.apmAvg ? b : a));
  const half = Math.floor(games.length / 2);
  const first = bucketOf(games.slice(0, half));
  const second = bucketOf(games.slice(half));
  const all = bucketOf(games);
  return {
    champion,
    games: games.length,
    share: Math.round((games.length / list.length) * 100),
    since: games[0].startedAt,
    winRate: all.winRate,
    apmAvg: all.apmAvg ?? 0,
    series,
    best: { kda: best.kda, apm: Math.round(best.apmAvg), startedAt: best.startedAt, result: best.result },
    firstHalfWr: first.reliable ? first.winRate : null,
    secondHalfWr: second.reliable ? second.winRate : null
  };
}
