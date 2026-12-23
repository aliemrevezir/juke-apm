import React from 'react';
import type { MatchSummary } from '@shared/types';
import { apmBands, byHour, bySessionPosition, byWeekday, hourHighlights, mainChampion, MIN_SAMPLE, winLossApm, type Bucket, type MainChampion } from '@shared/metrics/insights';
import { t, type MessageKey } from '@shared/i18n';
import { fmtNum, fmtPct, fmtShortDate } from '../lang';
import { INK, LinePlot, PLOT } from './charts';
import { Figures, Section } from './ui';

/**
 * İstatistik ekranının içgörü bölümleri: ne zaman kazanıyorsun, APM ve kazanma,
 * üst üste maçlar, main şampiyon. Yalnızca otomatik kaydedilen maçlarla beslenir.
 */

type Tone = 'high' | 'mid' | 'low' | 'few';

function tone(b: Bucket): Tone {
  if (!b.reliable || b.winRate === null) return 'few';
  if (b.winRate >= 55) return 'high';
  if (b.winRate >= 45) return 'mid';
  return 'low';
}

const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
const wrText = (b: Bucket) => (b.winRate === null ? '–' : fmtPct(Math.round(b.winRate)));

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
    <div className="legend">
      {(['high', 'mid', 'low', 'few'] as const).map((k) => (
        <span key={k}>
          <i className={`swatch ${k}`} />
          {t(`stats.legend.${k}` as MessageKey)}
        </span>
      ))}
    </div>
  );
}

/** Vertical bars: height is `value`, colour is the win rate. */
function Columns({ items }: { items: Array<{ key: string | number; label: string; value: number; top?: string; name?: string; bucket: Bucket }> }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="columns">
      {items.map((i) => (
        <div key={i.key} title={`${i.name ?? i.label} · ${t('stats.nGames', { n: i.bucket.games })} · ${wrText(i.bucket)}`}>
          <div className="column-track">
            {i.top && <b>{i.top}</b>}
            {i.bucket.games > 0 && <i className={tone(i.bucket)} style={{ height: `${Math.max(2, (i.value / max) * 82)}%` }} />}
          </div>
          <span>{i.label}</span>
        </div>
      ))}
    </div>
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
    <Section title={t('stats.when.title')} note={<Rich text={lines.join(' ')} />} aside={<Legend />}>
      <div className="when">
        <div>
          <h3>{t('stats.when.hours')}</h3>
          <Columns items={hours.map((h) => ({ key: h.hour, label: h.hour % 6 === 0 ? String(h.hour).padStart(2, '0') : '', name: hh(h.hour), value: h.games, bucket: h }))} />
        </div>
        <div>
          <h3>{t('stats.when.weekdays')}</h3>
          <Columns items={days.map((d) => ({ key: d.weekday, label: t(`stats.day.${d.weekday}` as MessageKey), value: d.games, bucket: d }))} />
        </div>
      </div>
      <p className="note">
        <Rich text={t('stats.when.weekend', { pct: hl.weekendShare })} />
      </p>
    </Section>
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
    <Section title={t('stats.apm.title')} note={insight ? <Rich text={insight} /> : undefined}>
      <div className="when">
        <div>
          <h3>{t('stats.apm.bands')}</h3>
          <Columns items={bands.map((b) => ({ key: b.min, label: b.min === b.max ? String(b.min) : `${b.min}–${b.max}`, value: b.winRate ?? 0, top: wrText(b), bucket: b }))} />
        </div>
        <div className="win-lose">
          <Figures
            items={[
              { label: t('stats.apm.win'), value: wl.win === null ? '–' : fmtNum(wl.win), tone: 'win', hint: t('stats.nGames', { n: wl.winGames }) },
              { label: t('stats.apm.lose'), value: wl.lose === null ? '–' : fmtNum(wl.lose), tone: 'lose', hint: t('stats.nGames', { n: wl.loseGames }) }
            ]}
          />
        </div>
      </div>
      {hourly.length > 1 && (
        <div className="sub-chart">
          <h3>{t('stats.apm.byHour')}</h3>
          <LinePlot data={hourly} x="hour" y="apm" name="APM" height={150} />
        </div>
      )}
    </Section>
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
  const toneOf = (b: Bucket) => (tone(b) === 'high' ? 'win' : tone(b) === 'low' ? 'lose' : undefined);
  return (
    <Section
      title={t('stats.tilt.title')}
      note={
        <>
          {verdict && <Rich text={`${verdict} `} />}
          {t('stats.tilt.sub', { sessions: s.sessions, avg: fmtNum(s.avgGames) })}
        </>
      }
    >
      <Figures
        items={s.positions.map((p) => ({
          label: t(`stats.tilt.pos${p.pos}` as MessageKey),
          value: wrText(p),
          tone: toneOf(p),
          hint: p.games ? `${t('stats.nGames', { n: p.games })} · ${p.apmAvg === null ? '–' : fmtNum(p.apmAvg)} APM` : t('stats.nGames', { n: 0 })
        }))}
      />
    </Section>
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
  const date = fmtShortDate(c.best.startedAt);
  const best = c.best.kda ? t('stats.main.best', { kda: c.best.kda, apm: c.best.apm, date }) : t('stats.main.bestNoKda', { apm: c.best.apm, date });
  const nth = (l: unknown) => `#${String(l)}`;
  return (
    <Section title={t('stats.main.title', { name: c.champion })} note={<Rich text={[t('stats.main.share', { pct: c.share }), trendLine(c), best].filter(Boolean).join(' ')} />}>
      <Figures
        items={[
          { label: t('stats.col.games'), value: fmtNum(c.games), hint: t('stats.main.since', { date: fmtShortDate(c.since) }) },
          { label: t('stats.winRate'), value: c.winRate === null ? '–' : fmtPct(Math.round(c.winRate)) },
          { label: t('stats.apmAvg'), value: fmtNum(c.apmAvg) }
        ]}
      />
      <div className="sub-chart">
        <h3>{t('stats.main.chart')}</h3>
        <LinePlot data={c.series} x="n" y="winRate" name={t('stats.winRate')} color={INK.win} height={150} domain={[0, 100]} percent reference={50} fmtX={nth} syncId="main" hideX />
        <p className="chart-label" style={{ marginLeft: PLOT.left }}>APM</p>
        <LinePlot data={c.series} x="n" y="apm" name="APM" height={100} fmtX={nth} syncId="main" />
      </div>
    </Section>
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
