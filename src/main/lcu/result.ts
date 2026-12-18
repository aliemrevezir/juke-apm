import type { MatchRecord, ResultSource } from '@shared/types';

/**
 * LCU (League Client) verisinden maç sonucunu çıkaran saf eşleştiriciler.
 * Live Client API'de maç kimliği yok; eşleme zaman + süre + takım üzerinden yapılır,
 * emin olunamayan durumda null (yanlış sonuç yazmaktan iyidir).
 */
export interface ResolvedResult {
  result: 'Win' | 'Lose';
  source: ResultSource;
  gameId: number | null;
}

/** Kayıttaki süre ile LCU süresi arasındaki tolerans: API düşünce kayıt ~20 sn erken biter, bitiş ekranı vs. */
export const DURATION_TOLERANCE_SEC = 240;
/** Oyun oluşturulma zamanı ile kayıt başlangıcı arasındaki yükleme ekranı payı */
export const CREATION_BEFORE_MS = 10 * 60_000;
export const CREATION_AFTER_MS = 2 * 60_000;
/** eog-stats-block yalnızca maçın hemen ardından anlamlı */
export const EOG_FRESH_MS = 15 * 60_000;

const TEAM_ID: Record<string, number> = { ORDER: 100, CHAOS: 200 };

/** Kaydın temsil ettiği tam maç süresi (sn): oyun içi saat kayıt başında kaçtaysa onu da ekle */
export function expectedGameLengthSec(rec: MatchRecord): number {
  return rec.durationSec + (rec.gameTimeAtStart ?? 0);
}

/** Oyun saatinin 0 olduğu an (ms epoch); oyun oluşturulma zamanı bundan biraz önce olur */
export function expectedGameStartMs(rec: MatchRecord): number {
  return Date.parse(rec.startedAt) - (rec.gameTimeAtStart ?? 0) * 1000;
}

function teamMatches(rec: MatchRecord, teamId: unknown): boolean {
  const mine = rec.game?.team ? TEAM_ID[rec.game.team.toUpperCase()] : undefined;
  if (mine === undefined || typeof teamId !== 'number') return true; // bilinmiyorsa engel olmasın
  return mine === teamId;
}

function durationMatches(rec: MatchRecord, lengthSec: unknown): boolean {
  if (typeof lengthSec !== 'number' || !Number.isFinite(lengthSec)) return false;
  const sec = lengthSec > 36_000 ? lengthSec / 1000 : lengthSec; // ms gelirse saniyeye çevir
  return Math.abs(sec - expectedGameLengthSec(rec)) <= DURATION_TOLERANCE_SEC;
}

interface EogBlock {
  gameId?: number;
  gameLength?: number;
  localPlayer?: { teamId?: number; stats?: { WIN?: number } };
  teams?: Array<{ teamId?: number; isWinningTeam?: boolean }>;
}

/**
 * /lol-end-of-game/v1/eog-stats-block: maç sonu ekranındaki blok.
 * Süre kayıtla eşleşmeli (süre yoksa kayıt son 15 dk içinde bitmiş olmalı) ve takım tutmalı.
 */
export function resultFromEog(raw: unknown, rec: MatchRecord, nowMs: number): ResolvedResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as EogBlock;
  const lp = d.localPlayer;
  if (!lp) return null;
  if (!teamMatches(rec, lp.teamId)) return null;
  if (d.gameLength !== undefined) {
    if (!durationMatches(rec, d.gameLength)) return null;
  } else if (nowMs - Date.parse(rec.endedAt) > EOG_FRESH_MS) {
    return null;
  }
  let win: boolean | null = null;
  const team = (d.teams ?? []).find((t) => t.teamId === lp.teamId);
  if (team && typeof team.isWinningTeam === 'boolean') win = team.isWinningTeam;
  else if (typeof lp.stats?.WIN === 'number') win = lp.stats.WIN === 1;
  if (win === null) return null;
  return { result: win ? 'Win' : 'Lose', source: 'lcu-eog', gameId: typeof d.gameId === 'number' ? d.gameId : null };
}

interface HistoryGame {
  gameId?: number;
  gameCreation?: number;
  gameDuration?: number;
  participants?: Array<{ teamId?: number; stats?: { win?: boolean } }>;
}

/**
 * /lol-match-history/v1/products/lol/current-summoner/matches: son maçlar.
 * Oluşturulma zamanı kayıt başlangıcının biraz öncesinde ve süre tutuyorsa eşleşir.
 * current-summoner listesinde participants yalnızca beni içerir; birden çoksa takımıma bakılır.
 */
export function resultFromHistory(raw: unknown, rec: MatchRecord): ResolvedResult | null {
  const games = extractGames(raw);
  const start = expectedGameStartMs(rec);
  for (const g of games) {
    if (typeof g.gameCreation !== 'number') continue;
    const delta = start - g.gameCreation; // pozitif: oyun kayıttan önce oluşturuldu (yükleme ekranı)
    if (delta < -CREATION_AFTER_MS || delta > CREATION_BEFORE_MS) continue;
    if (!durationMatches(rec, g.gameDuration)) continue;
    const parts = g.participants ?? [];
    const myTeam = rec.game?.team ? TEAM_ID[rec.game.team.toUpperCase()] : undefined;
    const mine = parts.length === 1 ? parts : parts.filter((p) => myTeam !== undefined && p.teamId === myTeam);
    const p = mine[0];
    if (!p || !teamMatches(rec, p.teamId)) continue;
    const win = p.stats?.win;
    if (typeof win !== 'boolean') continue;
    return { result: win ? 'Win' : 'Lose', source: 'lcu-history', gameId: typeof g.gameId === 'number' ? g.gameId : null };
  }
  return null;
}

function extractGames(raw: unknown): HistoryGame[] {
  if (!raw || typeof raw !== 'object') return [];
  const d = raw as { games?: { games?: HistoryGame[] } | HistoryGame[] };
  if (Array.isArray(d.games)) return d.games;
  if (d.games && Array.isArray(d.games.games)) return d.games.games;
  return [];
}
