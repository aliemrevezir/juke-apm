import React, { useEffect, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { MatchRecord, MatchSummary } from '@shared/types';
import { eventMarkers, formatDuration, perMinuteSeries, periodStats, rollingApmSeries } from '@shared/metrics/summarize';
import { gameModeLabel } from '@shared/liveclient/parse';
import { fmtDate, useMatches } from '../hooks';
import { Card, ChartTip } from '../components/ui';
import { ClickSplit, KeyBars, KeyGrid } from '../components/KeyCharts';
import { KeyboardHeatmap } from '../components/KeyboardHeatmap';
import { buildShareCard } from '@shared/shareCard';
import { renderShareCardPng } from '../shareCardCanvas';
import { t } from '@shared/i18n';

export function HistoryView() {
  const { matches } = useMatches();
  const [selected, setSelected] = useState<string | null>(null);
  if (selected) return <MatchDetail id={selected} onBack={() => setSelected(null)} />;
  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h1>{t('nav.history')}</h1>
          <p className="sub">{matches.length === 1 ? t('history.subOne') : t('history.sub', { n: matches.length })}</p>
        </div>
        <div className="row">
          <button className="btn sm" onClick={() => void window.lolapm.openMatchesFolder()}>
            {t('history.openFolder')}
          </button>
          <button className="btn sm" disabled={matches.length === 0} onClick={() => void window.lolapm.exportAllCsv()}>
            {t('history.exportAll')}
          </button>
        </div>
      </div>
      {matches.length === 0 ? (
        <div className="card empty">
          {t('history.empty')}
        </div>
      ) : (
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr>
                <th>{t('history.col.date')}</th>
                <th>{t('history.col.champion')}</th>
                <th>{t('history.col.mode')}</th>
                <th>{t('history.col.result')}</th>
                <th>{t('history.col.kda')}</th>
                <th className="num">{t('history.col.duration')}</th>
                <th className="num">{t('history.col.apmAvg')}</th>
                <th className="num">{t('history.col.eapm')}</th>
                <th className="num">{t('history.col.apmPeak')}</th>
                <th className="num">{t('history.col.cpsAvg')}</th>
                <th className="num">{t('history.col.cpsPeak')}</th>
                <th className="num">{t('history.col.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => (
                <MatchRow key={m.id} m={m} onClick={() => setSelected(m.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function MatchRow({ m, onClick }: { m: MatchSummary; onClick: () => void }) {
  return (
    <tr className="click" onClick={onClick}>
      <td>{fmtDate(m.startedAt)}</td>
      <td>{m.champion ?? (m.source === 'manual' ? t('common.manualSession') : '–')}</td>
      <td>{m.source === 'manual' && !m.gameMode ? '–' : gameModeLabel(m.gameMode)}</td>
      <td className={m.result === 'Win' ? 'win' : m.result === 'Lose' ? 'lose' : ''}>{m.result === 'Win' ? t('common.win') : m.result === 'Lose' ? t('common.loss') : '–'}</td>
      <td>{m.kda ?? '–'}</td>
      <td className="num">{formatDuration(m.durationSec)}</td>
      <td className="num">{m.apmAvg}</td>
      <td className="num">{m.eapmAvg}</td>
      <td className="num">{m.apmPeak60}</td>
      <td className="num">{m.cpsAvg}</td>
      <td className="num">{m.cpsPeak1}</td>
      <td className="num">{m.totalActions}</td>
    </tr>
  );
}

export function MatchDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [m, setM] = useState<MatchRecord | null | undefined>(undefined);
  const [savingCard, setSavingCard] = useState(false);
  useEffect(() => {
    void window.lolapm.getMatch(id).then(setM);
  }, [id]);
  if (m === undefined) return <div className="empty">{t('common.loading')}</div>;
  if (m === null)
    return (
      <div>
        <button className="back" onClick={onBack}>
          {t('match.back')}
        </button>
        <div className="empty">{t('match.notFound')}</div>
      </div>
    );

  const rolling = rollingApmSeries(m.perSecondActions, 5);
  const minutes = perMinuteSeries(m);
  const chart = rolling.map((p) => ({ t: p.t, apm: p.apm, cps: minutes[Math.floor(p.t / 60)]?.cps ?? 0 }));
  const markers = eventMarkers(m);
  const periods = periodStats(m);
  const markerColor: Record<string, string> = { kill: '#3dd68c', death: '#ff5d6c', assist: '#7cc1ff', objective: '#c89b3c', turret: '#c89b3c' };
  const counts = markers.reduce<Record<string, number>>((acc, k) => ({ ...acc, [k.kind]: (acc[k.kind] ?? 0) + 1 }), {});
  const title = m.game?.champion ? `${m.game.champion} · ${gameModeLabel(m.game.gameMode)}` : t('common.manualSession');

  const del = async () => {
    if (!confirm(t('match.confirmDelete'))) return;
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
    <div>
      <button className="back" onClick={onBack}>
        {t('match.back')}
      </button>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h1>{title}</h1>
          <p className="sub">
            {fmtDate(m.startedAt)} · {formatDuration(m.durationSec)}
            {m.game ? ` · ${m.game.kills}/${m.game.deaths}/${m.game.assists} · ${m.game.creepScore} CS` : ''}
            {m.game?.result ? (
              <>
                {' · '}
                <span className={m.game.result === 'Win' ? 'win' : 'lose'}>{m.game.result === 'Win' ? t('common.win') : t('common.loss')}</span>
                {m.resultSource?.startsWith('lcu') ? <span title={t('match.fromClientTitle')}>{t('match.fromClient')}</span> : null}
              </>
            ) : null}
          </p>
        </div>
        <div className="row">
          <button className="btn sm primary" disabled={savingCard} onClick={() => void saveCard()} title={t('match.saveCardTitle')}>
            {t('match.saveCard')}
          </button>
          <button className="btn sm" onClick={() => void window.lolapm.exportMatchCsv(m.id, 'timeline')}>
            {t('match.timelineCsv')}
          </button>
          <button className="btn sm" onClick={() => void window.lolapm.exportMatchCsv(m.id, 'keys')}>
            {t('match.keysCsv')}
          </button>
          <button className="btn sm danger" onClick={() => void del()}>
            {t('match.delete')}
          </button>
        </div>
      </div>

      <div className="grid cols-5">
        <Card label={t('match.apmAvg')} value={m.apm.avg} />
        <Card label={t('match.eapmAvg')} value={m.apm.effAvg ?? '–'} />
        <Card label={t('match.apmPeak')} value={m.apm.peak60} />
        <Card label={t('match.cpsAvg')} value={m.cps.avg} />
        <Card label={t('match.cpsPeak')} value={m.cps.peak1} />
      </div>

      <h2>
        {t('match.chart')}
        {markers.length > 0 && (
          <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, marginLeft: 12 }}>
            <span className="win">│</span> {t('match.kills', { n: counts.kill ?? 0 })} · <span className="lose">│</span> {t('match.deaths', { n: counts.death ?? 0 })} · <span style={{ color: '#7cc1ff' }}>│</span> {t('match.assists', { n: counts.assist ?? 0 })}
          </span>
        )}
      </h2>
      <div className="card" style={{ height: 260, padding: '12px 8px 4px' }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chart} margin={{ top: 4, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#243043" vertical={false} />
            <XAxis dataKey="t" tickFormatter={(t: number) => formatDuration(t)} stroke="#8b96a8" fontSize={11} minTickGap={40} />
            <YAxis yAxisId="apm" stroke="#8b96a8" fontSize={11} width={36} />
            <YAxis yAxisId="cps" orientation="right" stroke="#8b96a8" fontSize={11} width={30} />
            <Tooltip content={<ChartTip fmt={(l) => formatDuration(Number(l))} />} />
            {markers.map((k, i) => (
              <ReferenceLine key={i} yAxisId="apm" x={Math.round(k.t / 5) * 5} stroke={markerColor[k.kind]} strokeOpacity={0.7} strokeDasharray={k.kind === 'assist' ? '2 4' : undefined} />
            ))}
            <Bar yAxisId="cps" dataKey="cps" name={t('match.seriesCps')} fill="#3fa0ff" opacity={0.35} isAnimationActive={false} />
            <Line yAxisId="apm" type="monotone" dataKey="apm" name="APM" stroke="#f0c96a" dot={false} strokeWidth={2} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {periods.length > 0 && (
        <>
          <h2>{t('match.periods')}</h2>
          <div className="grid cols-3">
            {periods.map((p) => (
              <div className="card" key={p.label}>
                <div className="label">
                  {p.label} · {formatDuration(p.fromSec)}–{formatDuration(p.toSec)}
                </div>
                <div className="value">
                  {p.apm} <span className="unit" style={{ fontSize: 13, color: 'var(--muted)' }}>APM</span>
                </div>
                <div style={{ color: 'var(--muted)', fontSize: 13 }}>{t('match.cpsPerSec', { n: p.cps })}</div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="grid cols-2" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="label" style={{ marginBottom: 12 }}>
            {t('match.gameKeys')}
          </div>
          <KeyGrid keyCounts={m.keyCounts} />
          <div className="label" style={{ margin: '18px 0 10px' }}>
            {t('match.mouse')}
          </div>
          <ClickSplit clicks={m.clicks} />
        </div>
        <div className="card">
          <div className="label" style={{ marginBottom: 12 }}>
            {t('match.topKeys')}
          </div>
          <KeyBars keyCounts={m.keyCounts} limit={12} />
        </div>
      </div>

      <h2>{t('match.heatmap')}</h2>
      <div className="card">
        <KeyboardHeatmap keyCounts={m.keyCounts} clicks={m.clicks} />
      </div>

      <div className="grid cols-4" style={{ marginTop: 14 }}>
        <Card label={t('common.totalActions')} value={m.totals.actions} />
        <Card label={t('common.keyPresses')} value={m.totals.keys} />
        <Card label={t('match.clicks')} value={m.totals.clicks} />
        <Card label={t('match.effective')} value={m.totals.effective ?? '–'} />
      </div>
    </div>
  );
}
