import type { MatchRecord, MatchSummary } from './types';

function cell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // Formül enjeksiyonu: Live Client'tan gelen metinler (şampiyon, mod) tablolama programında formül olmasın
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;']/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function rows(lines: unknown[][]): string {
  return lines.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** Tek maçın saniyelik zaman çizelgesi */
export function matchTimelineCsv(m: MatchRecord): string {
  const head = ['second', 'actions', 'clicks', 'rolling_apm60'];
  const out: unknown[][] = [head];
  let sum = 0;
  for (let i = 0; i < m.perSecondActions.length; i++) {
    sum += m.perSecondActions[i];
    if (i >= 60) sum -= m.perSecondActions[i - 60];
    const window = Math.min(i + 1, 60);
    out.push([i, m.perSecondActions[i], m.perSecondClicks[i] ?? 0, Math.round((sum / window) * 60)]);
  }
  return rows(out);
}

/** Maç listesi özeti */
export function matchesCsv(list: MatchSummary[]): string {
  const head = ['id', 'started_at', 'duration_sec', 'source', 'champion', 'game_mode', 'result', 'kda', 'apm_avg', 'apm_peak60', 'eapm_avg', 'cps_avg', 'cps_peak1', 'total_actions'];
  return rows([head, ...list.map((m) => [m.id, m.startedAt, m.durationSec, m.source, m.champion, m.gameMode, m.result, m.kda, m.apmAvg, m.apmPeak60, m.eapmAvg, m.cpsAvg, m.cpsPeak1, m.totalActions])]);
}

/** Tuş dağılımı */
export function keysCsv(m: MatchRecord): string {
  const entries = Object.entries(m.keyCounts).sort((a, b) => b[1] - a[1]);
  return rows([['key', 'count'], ...entries, ['mouse_left', m.clicks.left], ['mouse_right', m.clicks.right], ['mouse_middle', m.clicks.middle]]);
}
