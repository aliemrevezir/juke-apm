import React, { useEffect, useState } from 'react';
import { KeyboardHeatmap } from '../components/KeyboardHeatmap';
import { Insights } from '../components/Insights';
import type { KeyTotals } from '../../preload/index';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { aggregateByChampion, overall, trendByDay } from '@shared/metrics/summarize';
import { useMatches } from '../hooks';
import { Card, ChartTip } from '../components/ui';
import { t } from '@shared/i18n';

export function StatsView() {
  const { matches } = useMatches();
  const o = overall(matches);
  const days = trendByDay(matches);
  const champs = aggregateByChampion(matches);
  const [totals, setTotals] = useState<KeyTotals | null>(null);
  useEffect(() => {
    void window.lolapm.keyTotals().then(setTotals);
  }, [matches]);

  return (
    <div>
      <h1>{t('nav.stats')}</h1>
      <p className="sub">{t('stats.sub')}</p>
      {matches.length === 0 ? (
        <div className="card empty">{t('stats.empty')}</div>
      ) : (
        <>
          <div className="grid cols-4">
            <Card label={t('stats.games')} value={o.games} />
            <Card label={t('stats.totalTime')} value={t('stats.minutes', { n: o.totalMinutes })} />
            <Card label={t('stats.apmAvg')} value={o.apmAvg} />
            <Card label={t('stats.apmBest')} value={o.apmBest} />
            <Card label={t('stats.cpsAvg')} value={o.cpsAvg} />
            <Card label={t('stats.cpsBest')} value={o.cpsBest} />
            <Card label={t('stats.winRate')} value={o.winRate === null ? '–' : `${o.winRate}%`} />
            <Card label={t('stats.eapmAvg')} value={matches.length ? Math.round((matches.reduce((a, m) => a + m.eapmAvg, 0) / matches.length) * 10) / 10 : '–'} />
          </div>

          <h2>{t('stats.daily')}</h2>
          <div className="card" style={{ height: 240, padding: '12px 8px 4px' }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={days} margin={{ top: 4, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#243043" vertical={false} />
                <XAxis dataKey="day" stroke="#8b96a8" fontSize={11} />
                <YAxis yAxisId="apm" stroke="#8b96a8" fontSize={11} width={36} />
                <YAxis yAxisId="cps" orientation="right" stroke="#8b96a8" fontSize={11} width={30} />
                <Tooltip content={<ChartTip />} />
                <Line yAxisId="apm" type="monotone" dataKey="apmAvg" name={t('stats.seriesApm')} stroke="#f0c96a" strokeWidth={2} />
                <Line yAxisId="cps" type="monotone" dataKey="cpsAvg" name={t('stats.seriesCps')} stroke="#3fa0ff" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <Insights matches={matches} />

          {totals && totals.games > 0 && (
            <>
              <h2>{t('stats.heatmap')}</h2>
              <div className="card">
                <KeyboardHeatmap keyCounts={totals.keyCounts} clicks={totals.clicks} />
              </div>
            </>
          )}

          <h2>{t('stats.byChampion')}</h2>
          <div className="card" style={{ padding: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>{t('stats.col.champion')}</th>
                  <th className="num">{t('stats.col.games')}</th>
                  <th className="num">{t('stats.seriesApm')}</th>
                  <th className="num">{t('stats.seriesCps')}</th>
                  <th className="num">{t('stats.col.wl')}</th>
                </tr>
              </thead>
              <tbody>
                {champs.map((c) => (
                  <tr key={c.champion}>
                    <td>{c.champion}</td>
                    <td className="num">{c.games}</td>
                    <td className="num">{c.apmAvg}</td>
                    <td className="num">{c.cpsAvg}</td>
                    <td className="num">
                      <span className="win">{c.wins}</span> / <span className="lose">{c.losses}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
