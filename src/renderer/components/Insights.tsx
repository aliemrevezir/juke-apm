import React from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { MatchSummary } from '@shared/types';
import { apmBands, byHour, bySessionPosition, byWeekday, hourHighlights, mainChampion, MIN_SAMPLE, winLossApm, type Bucket, type MainChampion } from '@shared/metrics/insights';
import { locale, t, type MessageKey } from '@shared/i18n';
import { ChartTip } from './ui';

/**
 * İstatistik ekranının içgörü bölümleri: ne zaman kazanıyorsun, APM ve kazanma,
 * üst üste maçlar, main şampiyon. Yalnızca otomatik kaydedilen maçlarla beslenir.
 */

const COLORS = { high: '#f0c96a', mid: '#a8823a', low: '#d0505e', few: '#2c3546' };

function tone(b: Bucket): keyof typeof COLORS {
  if (!b.reliable || b.winRate === null) return 'few';
  if (b.winRate >= 55) return 'high';
  if (b.winRate >= 45) return 'mid';
  return 'low';
}

const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const wrText = (b: Bucket) => (b.winRate === null ? '–' : `${Math.round(b.winRate)}%`);

/** `**kalın**` işaretlerini <b> yapar. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split('**').map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <React.Fragment key={i}>{part}</React.Fragment>))}
    </>
  );
}

function Legend() {
  return (
    <div className="ins-legend">
      {(['high', 'mid', 'low', 'few'] as const).map((k) => (
        <span key={k}>
          <i style={{ background: COLORS[k] }} />
          {t(`stats.legend.${k}` as MessageKey)}
        </span>
      ))}
    </div>
  );
}

/** Dikey çubuklar: yükseklik `value`, renk kazanma oranı. */
function Columns({ items }: { items: Array<{ key: string | number; label: string; value: number; top: string; bucket: Bucket }> }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="ins-cols">
      {items.map((i) => (
        <div key={i.key} className="ins-col" title={`${i.label} · ${t('stats.nGames', { n: i.bucket.games })} · ${wrText(i.bucket)}`}>
          <span className="top">{i.top}</span>
          <div className="track">
            <div className="fill" style={{ height: `${Math.max(3, (i.value / max) * 100)}%`, background: COLORS[tone(i.bucket)] }} />
          </div>
          <span className="lbl">{i.label}</span>
        </div>
      ))}
    </div>
  );
}

function HourDial({ hours, total }: { hours: ReturnType<typeof byHour>; total: number }) {
  const size = 280;
  const c = size / 2;
  const r0 = 64;
  const maxLen = 66;
  const max = Math.max(1, ...hours.map((h) => h.games));
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="ins-dial" role="img">
      <circle cx={c} cy={c} r={r0 + maxLen + 8} fill="none" stroke="#1c2433" />
      {hours.map((h) => {
        const a = (h.hour / 24) * Math.PI * 2 - Math.PI / 2;
        const len = h.games ? 6 + (h.games / max) * (maxLen - 6) : 1;
        const x1 = c + Math.cos(a) * r0;
        const y1 = c + Math.sin(a) * r0;
        return (
          <line key={h.hour} x1={x1} y1={y1} x2={c + Math.cos(a) * (r0 + len)} y2={c + Math.sin(a) * (r0 + len)} stroke={h.games ? COLORS[tone(h)] : '#243043'} strokeWidth={8} strokeLinecap="round">
            <title>{`${hh(h.hour)} · ${t('stats.nGames', { n: h.games })} · ${wrText(h)}`}</title>
          </line>
        );
      })}
      {[0, 6, 12, 18].map((h) => {
        const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
        return (
          <text key={h} x={c + Math.cos(a) * (r0 - 16)} y={c + Math.sin(a) * (r0 - 16) + 4} textAnchor="middle" className="tick">
            {String(h).padStart(2, '0')}
          </text>
        );
      })}
      <text x={c} y={c + 6} textAnchor="middle" className="big">
        {total}
      </text>
    </svg>
  );
}

function WhenSection({ games }: { games: MatchSummary[] }) {
  const hours = byHour(games);
  const days = byWeekday(games);
  const hl = hourHighlights(games);
  const lines: string[] = [];
  if (hl.peakHour !== null) lines.push(t('stats.when.peak', { hour: hh(hl.peakHour) }));
  if (hl.bestHour) lines.push(t('stats.when.best', { hour: hh(hl.bestHour.hour), wr: Math.round(hl.bestHour.winRate!), n: hl.bestHour.decided }));
  if (hl.worstHour) lines.push(t('stats.when.worst', { hour: hh(hl.worstHour.hour), wr: Math.round(hl.worstHour.winRate!) }));
  if (hl.lateNight.reliable) lines.push(t('stats.when.late', { wr: Math.round(hl.lateNight.winRate!), n: hl.lateNight.decided }));
  if (!hl.bestHour) lines.push(t('stats.when.few', { n: MIN_SAMPLE }));

  return (
    <>
      <h2>{t('stats.when.title')}</h2>
      <div className="card ins-when">
        <div className="ins-text">
          {lines.map((l) => (
            <p key={l}>
              <Rich text={l} />
            </p>
          ))}
          <Legend />
        </div>
        <HourDial hours={hours} total={games.length} />
        <div>
          <div className="label">{t('stats.when.weekdays')}</div>
          <Columns items={days.map((d) => ({ key: d.weekday, label: t(`stats.day.${d.weekday}` as MessageKey), value: d.games, top: d.reliable ? wrText(d) : '', bucket: d }))} />
          <p className="ins-note">
            <Rich text={t('stats.when.weekend', { pct: hl.weekendShare })} />
          </p>
        </div>
      </div>
    </>
  );
}

function ApmSection({ games }: { games: MatchSummary[] }) {
  const bands = apmBands(games);
  const wl = winLossApm(games);
  const hourly = byHour(games)
    .filter((h) => h.games > 0)
    .map((h) => ({ hour: hh(h.hour), apm: h.apmAvg }));
  const lo = bands[0];
  const hi = bands[bands.length - 1];
  const insight = bands.length >= 2 && lo.reliable && hi.reliable ? t('stats.apm.bandsInsight', { hi: hi.min, hiWr: Math.round(hi.winRate!), lo: bands[1].min, loWr: Math.round(lo.winRate!) }) : null;

  return (
    <>
      <h2>{t('stats.apm.title')}</h2>
      <div className="grid ins-apm">
        <div className="card">
          <div className="label">{t('stats.apm.bands')}</div>
          <Columns items={bands.map((b) => ({ key: b.min, label: `${b.min}–${b.max}`, value: b.winRate ?? 0, top: wrText(b), bucket: b }))} />
          {insight && (
            <p className="ins-note">
              <Rich text={insight} />
            </p>
          )}
        </div>
        <div className="grid" style={{ gridTemplateRows: 'auto auto' }}>
          <div className="card">
            <div className="label">{t('stats.apm.win')}</div>
            <div className="value" style={{ color: 'var(--green)' }}>{wl.win ?? '–'}</div>
            <div className="ins-note">{t('stats.nGames', { n: wl.winGames })}</div>
          </div>
          <div className="card">
            <div className="label">{t('stats.apm.lose')}</div>
            <div className="value" style={{ color: 'var(--red)' }}>{wl.lose ?? '–'}</div>
            <div className="ins-note">{t('stats.nGames', { n: wl.loseGames })}</div>
          </div>
        </div>
      </div>
      {hourly.length > 1 && (
        <div className="card" style={{ height: 200, padding: '12px 8px 4px', marginTop: 14 }}>
          <div className="label" style={{ padding: '0 10px 6px' }}>{t('stats.apm.byHour')}</div>
          <ResponsiveContainer width="100%" height="85%">
            <LineChart data={hourly} margin={{ top: 4, right: 14, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#243043" vertical={false} />
              <XAxis dataKey="hour" stroke="#8b96a8" fontSize={11} />
              <YAxis stroke="#8b96a8" fontSize={11} width={36} />
              <Tooltip content={<ChartTip />} />
              <Line type="monotone" dataKey="apm" name="APM" stroke="#f0c96a" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </>
  );
}

function TiltSection({ games }: { games: MatchSummary[] }) {
  const s = bySessionPosition(games);
  const first = s.positions[0];
  const late = s.positions[s.positions.length - 1];
  let verdict: string | null = null;
  if (first.reliable && late.reliable) {
    const d = Math.round(late.winRate! - first.winRate!);
    verdict = Math.abs(d) < 3 ? t('stats.tilt.flat') : d < 0 ? t('stats.tilt.drop', { d: -d }) : t('stats.tilt.rise', { d });
  }
  return (
    <>
      <h2>{t('stats.tilt.title')}</h2>
      <p className="sub" style={{ marginBottom: 10 }}>{t('stats.tilt.sub', { sessions: s.sessions, avg: s.avgGames })}</p>
      <div className="grid cols-3">
        {s.positions.map((p) => (
          <div key={p.pos} className="card ins-pos" style={{ borderTopColor: COLORS[tone(p)] }}>
            <div className="label">{t(`stats.tilt.pos${p.pos}` as MessageKey)}</div>
            <div className="value">{wrText(p)}</div>
            <div className="ins-note">
              {t('stats.nGames', { n: p.games })} · {p.apmAvg ?? '–'} APM
            </div>
          </div>
        ))}
      </div>
      {verdict && (
        <p className="ins-note" style={{ marginTop: 10 }}>
          <Rich text={verdict} />
        </p>
      )}
    </>
  );
}

function trendLine(c: MainChampion): string {
  if (c.firstHalfWr === null || c.secondHalfWr === null) return '';
  const a = Math.round(c.firstHalfWr);
  const b = Math.round(c.secondHalfWr);
  if (Math.abs(b - a) < 5) return t('stats.main.same');
  return t(b > a ? 'stats.main.better' : 'stats.main.worse', { a, b });
}

function MainSection({ games }: { games: MatchSummary[] }) {
  const c = mainChampion(games);
  if (!c || c.games < 2) return null;
  const trend = trendLine(c);
  const date = shortDate(c.best.startedAt);
  return (
    <>
      <h2>{t('stats.main.title')}</h2>
      <div className="grid ins-main">
        <div className="card" style={{ height: 260, padding: '12px 8px 4px' }}>
          <div className="label" style={{ display: 'flex', justifyContent: 'space-between', padding: '0 10px 6px' }}>
            <span>{t('stats.main.chart')}</span>
            {c.winRate !== null && <span style={{ color: 'var(--gold-2)', fontWeight: 700 }}>{c.winRate}%</span>}
          </div>
          <ResponsiveContainer width="100%" height="88%">
            <LineChart data={c.series} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#243043" vertical={false} />
              <XAxis dataKey="n" stroke="#8b96a8" fontSize={11} />
              <YAxis yAxisId="wr" domain={[0, 100]} stroke="#8b96a8" fontSize={11} width={36} unit="%" />
              <YAxis yAxisId="apm" orientation="right" stroke="#8b96a8" fontSize={11} width={36} />
              <ReferenceLine yAxisId="wr" y={50} stroke="#8b96a8" strokeDasharray="4 4" />
              <Tooltip content={<ChartTip fmt={(l) => `#${String(l)}`} />} />
              <Line yAxisId="wr" type="monotone" dataKey="winRate" name={t('stats.winRate')} stroke="#c3a0ff" strokeWidth={2} dot={false} connectNulls />
              <Line yAxisId="apm" type="monotone" dataKey="apm" name="APM" stroke="#3fa0ff" strokeWidth={1} strokeOpacity={0.35} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="card ins-champ">
          <div className="label">{t('stats.main.since', { date: shortDate(c.since) })}</div>
          <div className="name">{c.champion}</div>
          <div className="value">
            {c.games} <span className="unit">{t('stats.col.games')}</span>
          </div>
          <p>
            <Rich text={t('stats.main.share', { pct: c.share })} /> {trend}
          </p>
          <p className="ins-note">
            <Rich text={c.best.kda ? t('stats.main.best', { kda: c.best.kda, apm: c.best.apm, date }) : t('stats.main.bestNoKda', { apm: c.best.apm, date })} />
          </p>
        </div>
      </div>
    </>
  );
}

export function Insights({ matches }: { matches: MatchSummary[] }) {
  const games = matches.filter((m) => m.source === 'auto');
  if (games.length === 0) return null;
  return (
    <>
      <WhenSection games={games} />
      <ApmSection games={games} />
      <TiltSection games={games} />
      <MainSection games={games} />
    </>
  );
}
