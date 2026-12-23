import React, { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { GameEvent, MatchRecord, MatchSummary } from '@shared/types';
import { eventMarkers, formatDuration, perMinuteSeries, periodStats, rollingApmSeries, type Marker } from '@shared/metrics/summarize';
import { gameModeLabel } from '@shared/liveclient/parse';
import { useMatches } from '../hooks';
import { fmtDate, fmtDay, fmtNum, fmtTime } from '../lang';
import { ConfirmDialog, Empty, Figures, Menu, Page, Section } from '../components/ui';
import { axis, ChartTip, INK, PLOT } from '../components/charts';
import { ChevronIcon } from '../components/icons';
import { ClickSplit, KeyBars } from '../components/KeyCharts';
import { KeyboardHeatmap } from '../components/KeyboardHeatmap';
import { buildShareCard } from '@shared/shareCard';
import { renderShareCardPng } from '../shareCardCanvas';
import { t } from '@shared/i18n';

export const HistoryView = React.memo(function HistoryView() {
  const { matches } = useMatches();
  const [selected, setSelected] = useState<string | null>(null);
  const [returned, setReturned] = useState(false);
  if (selected)
    return (
      <MatchDetail
        id={selected}
        onBack={() => {
          setSelected(null);
          setReturned(true);
        }}
      />
    );
  return <MatchList matches={matches} enter={returned ? 'pop' : undefined} onOpen={setSelected} />;
});

function groupByDay(matches: MatchSummary[]): Array<{ day: string; list: MatchSummary[] }> {
  const out: Array<{ day: string; list: MatchSummary[] }> = [];
  for (const m of matches) {
    const day = fmtDay(m.startedAt);
    const last = out[out.length - 1];
    if (last?.day === day) last.list.push(m);
    else out.push({ day, list: [m] });
  }
  return out;
}

function MatchList({ matches, enter, onOpen }: { matches: MatchSummary[]; enter?: 'pop'; onOpen: (id: string) => void }) {
  const top = Math.max(1, ...matches.map((m) => m.apmAvg));
  // The list arrives a moment after the page: the saved scroll position only applies once it has rows
  return (
    <Page
      title={t('nav.history')}
      sub={matches.length === 1 ? t('history.subOne') : t('history.sub', { n: matches.length })}
      enter={enter}
      scrollKey={matches.length ? 'history' : undefined}
      actions={
        <>
          <button className="btn" onClick={() => void window.lolapm.openMatchesFolder()}>
            {t('history.openFolder')}
          </button>
          <button className="btn" disabled={matches.length === 0} onClick={() => void window.lolapm.exportAllCsv()}>
            {t('history.exportAll')}
          </button>
        </>
      }
    >
      {matches.length === 0 ? (
        <Empty title={t('history.emptyTitle')}>{t('history.empty')}</Empty>
      ) : (
        <div className="matches">
          <div className="match-row match-head" aria-hidden="true">
            <span />
            <span>{t('history.col.result')}</span>
            <span>{t('history.col.kda')}</span>
            <span className="num">{t('history.col.duration')}</span>
            <span>{t('history.col.apmAvg')}</span>
            <span className="num">{t('history.col.apmPeak')}</span>
            <span className="num wide">{t('history.col.cpsAvg')}</span>
            <span className="num wide">{t('history.col.time')}</span>
            <span />
          </div>
          {groupByDay(matches).map(({ day, list }) => (
            <section key={day}>
              <h2>{day}</h2>
              {list.map((m) => (
                <MatchRow key={m.id} m={m} top={top} onClick={() => onOpen(m.id)} />
              ))}
            </section>
          ))}
        </div>
      )}
    </Page>
  );
}

function Result({ result }: { result: 'Win' | 'Lose' | null | undefined }) {
  if (!result) return <span>–</span>;
  return <span className={result === 'Win' ? 'win' : 'lose'}>{t(result === 'Win' ? 'common.win' : 'common.loss')}</span>;
}

function MatchRow({ m, top, onClick }: { m: MatchSummary; top: number; onClick: () => void }) {
  return (
    <button className="match-row" onClick={onClick}>
      <span className="who">
        <b>{m.champion ?? (m.source === 'manual' ? t('common.manualSession') : '–')}</b>
        {m.source === 'manual' && !m.gameMode ? null : <small>{gameModeLabel(m.gameMode)}</small>}
      </span>
      <Result result={m.result} />
      <span>{m.kda ?? '–'}</span>
      <span className="num">{formatDuration(m.durationSec)}</span>
      <span className="apm">
        <b>{fmtNum(Math.round(m.apmAvg))}</b>
        <i style={{ width: `${(m.apmAvg / top) * 72}px` }} />
      </span>
      <span className="num">{fmtNum(m.apmPeak60)}</span>
      <span className="num wide">{fmtNum(m.cpsAvg)}</span>
      <span className="num wide quiet">{fmtTime(m.startedAt)}</span>
      <ChevronIcon />
    </button>
  );
}

type EventKind = 'kill' | 'death' | 'assist' | 'objective';
const EVENT_KINDS: EventKind[] = ['kill', 'death', 'assist', 'objective'];
const kindOf = (k: GameEvent['kind']): EventKind => (k === 'kill' || k === 'death' || k === 'assist' ? k : 'objective');

/** Told apart by shape as well as colour */
function EventGlyph({ kind }: { kind: EventKind }) {
  return (
    <svg className={`glyph ${kind}`} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      {kind === 'kill' && <circle cx="5" cy="5" r="4" fill="currentColor" />}
      {kind === 'death' && <path d="M1.8 1.8l6.4 6.4M8.2 1.8 1.8 8.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
      {kind === 'assist' && <circle cx="5" cy="5" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.6" />}
      {kind === 'objective' && <path d="M5 .6 9.4 5 5 9.4.6 5Z" fill="currentColor" />}
    </svg>
  );
}

const EVENT_LABEL = { kill: 'match.kills', death: 'match.deaths', assist: 'match.assists', objective: 'match.objectives' } as const;

function MatchChart({ m, markers }: { m: MatchRecord; markers: Marker[] }) {
  const end = Math.max(1, m.perSecondActions.length - 1);
  const apm = useMemo(() => rollingApmSeries(m.perSecondActions, 5), [m]);
  const cps = useMemo(() => {
    const minutes = perMinuteSeries(m);
    // Close the last step at the end of the match
    return [...minutes.map((p) => ({ t: (p.minute - 1) * 60, cps: p.cps })), { t: end, cps: minutes[minutes.length - 1]?.cps ?? 0 }];
  }, [m, end]);
  const step = end > 40 * 60 ? 600 : end > 10 * 60 ? 300 : 60;
  const ticks = Array.from({ length: Math.floor(end / step) + 1 }, (_, i) => i * step);
  const time = (v: unknown) => formatDuration(Number(v));
  const x = { dataKey: 't', type: 'number' as const, domain: [0, end] as [number, number], ticks, ...axis };
  const margin = { top: 8, right: PLOT.right, left: 0, bottom: 0 };
  return (
    <div className="match-chart">
      {markers.length > 0 && (
        <div className="lane" style={{ marginLeft: PLOT.left, marginRight: PLOT.right }}>
          {markers.map((k, i) => (
            <span key={i} style={{ left: `${(k.t / end) * 100}%` }} title={formatDuration(k.t)}>
              <EventGlyph kind={kindOf(k.kind)} />
            </span>
          ))}
        </div>
      )}
      <div style={{ height: 220 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={apm} margin={margin}>
            <CartesianGrid stroke={INK.grid} vertical={false} />
            <XAxis {...x} hide />
            <YAxis {...axis} width={PLOT.left} tickFormatter={fmtNum} />
            {markers.map((k, i) => (
              <ReferenceLine key={i} x={k.t} stroke="rgba(255,255,255,0.12)" />
            ))}
            <Tooltip cursor={{ stroke: 'rgba(255,255,255,0.3)' }} content={<ChartTip fmt={time} />} />
            <Line type="linear" dataKey="apm" name="APM" stroke={INK.apm} strokeWidth={2} strokeLinejoin="round" dot={false} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="chart-label" style={{ marginLeft: PLOT.left }}>{t('match.seriesCps')}</p>
      <div style={{ height: 92 }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={cps} margin={margin}>
            <CartesianGrid stroke={INK.grid} vertical={false} />
            <XAxis {...x} tickFormatter={time} />
            <YAxis {...axis} width={PLOT.left} tickCount={3} tickFormatter={fmtNum} />
            <Tooltip cursor={{ stroke: 'rgba(255,255,255,0.3)' }} content={<ChartTip fmt={time} />} />
            <Area type="stepAfter" dataKey="cps" name="CPS" stroke={INK.plain} strokeWidth={1.5} fill={INK.plain} fillOpacity={0.16} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function MatchDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [m, setM] = useState<MatchRecord | null | undefined>(undefined);
  const [savingCard, setSavingCard] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    void window.lolapm.getMatch(id).then(setM);
  }, [id]);

  const back = { label: t('nav.history'), onClick: onBack };
  if (m === undefined)
    return (
      <Page title="" back={back}>
        {null}
      </Page>
    );
  if (m === null)
    return (
      <Page title={t('nav.history')} back={back}>
        <Empty title={t('match.notFound')} />
      </Page>
    );

  const markers = eventMarkers(m);
  const periods = periodStats(m);
  const g = m.game;

  const del = async () => {
    setConfirming(false);
    if (await window.lolapm.deleteMatch(m.id)) onBack();
  };

  const saveCard = async () => {
    setSavingCard(true);
    try {
      await window.lolapm.saveShareCard(m.id, renderShareCardPng(buildShareCard(m)));
    } finally {
      setSavingCard(false);
    }
  };

  return (
    <>
      <Page
        title={g?.champion || t('common.manualSession')}
        sub={
          <>
            {g?.result ? (
              <>
                <span title={m.resultSource?.startsWith('lcu') ? t('match.fromClientTitle') : undefined}>
                  <Result result={g.result} />
                </span>
                {' · '}
              </>
            ) : null}
            {[g ? gameModeLabel(g.gameMode) : null, fmtDate(m.startedAt), formatDuration(m.durationSec)].filter(Boolean).join(' · ')}
          </>
        }
        back={back}
        enter="push"
        actions={
          <>
            <button className="btn quiet" onClick={() => setConfirming(true)}>
              {t('match.delete')}
            </button>
            <Menu
              label={t('match.export')}
              items={[
                { label: t('match.timelineCsv'), onSelect: () => void window.lolapm.exportMatchCsv(m.id, 'timeline') },
                { label: t('match.keysCsv'), onSelect: () => void window.lolapm.exportMatchCsv(m.id, 'keys') }
              ]}
            />
            <button className="btn primary" disabled={savingCard} onClick={() => void saveCard()} title={t('match.saveCardTitle')}>
              {t('match.saveCard')}
            </button>
          </>
        }
      >
        <Figures
          lead
          items={[
            { label: t('match.apmAvg'), value: fmtNum(Math.round(m.apm.avg)), tone: 'apm' },
            { label: t('match.apmPeak'), value: fmtNum(m.apm.peak60) },
            { label: t('match.eapmAvg'), value: m.apm.effAvg == null ? '–' : fmtNum(Math.round(m.apm.effAvg)), title: t('live.eapmTitle') },
            { label: t('match.cpsAvg'), value: fmtNum(m.cps.avg) },
            { label: t('match.cpsPeak'), value: fmtNum(m.cps.peak1) },
            ...(g ? [{ label: t('history.col.kda'), value: `${g.kills}/${g.deaths}/${g.assists}`, hint: `${g.creepScore} CS` }] : [])
          ]}
        />

        <Section
          title={t('match.chart')}
          aside={
            markers.length > 0 && (
              <div className="legend">
                {EVENT_KINDS.map((k) => {
                  const n = markers.filter((x) => kindOf(x.kind) === k).length;
                  return n > 0 ? (
                    <span key={k}>
                      <EventGlyph kind={k} />
                      {t(EVENT_LABEL[k], { n })}
                    </span>
                  ) : null;
                })}
              </div>
            )
          }
        >
          <MatchChart m={m} markers={markers} />
        </Section>

        {periods.length > 0 && (
          <Section title={t('match.periods')}>
            <Figures items={periods.map((p) => ({ label: `${p.label}, ${formatDuration(p.fromSec)}–${formatDuration(p.toSec)}`, value: fmtNum(p.apm), unit: 'APM', hint: `${fmtNum(p.cps)} CPS` }))} />
          </Section>
        )}

        <Section title={t('match.heatmap')}>
          <KeyboardHeatmap keyCounts={m.keyCounts} />
        </Section>

        <div className="split">
          <Section title={t('match.topKeys')}>
            <KeyBars keyCounts={m.keyCounts} />
          </Section>
          <div>
            <Section title={t('match.mouse')}>
              <ClickSplit clicks={m.clicks} />
            </Section>
            <Section title={t('match.totals')}>
              <Figures
                items={[
                  { label: t('common.totalActions'), value: fmtNum(m.totals.actions) },
                  { label: t('common.keyPresses'), value: fmtNum(m.totals.keys) },
                  { label: t('match.clicks'), value: fmtNum(m.totals.clicks) },
                  { label: t('match.effective'), value: m.totals.effective == null ? '–' : fmtNum(m.totals.effective) }
                ]}
              />
            </Section>
          </div>
        </div>
      </Page>
      {confirming && <ConfirmDialog title={t('match.confirmDeleteTitle')} body={t('match.confirmDelete')} action={t('match.delete')} onConfirm={() => void del()} onCancel={() => setConfirming(false)} />}
    </>
  );
}
