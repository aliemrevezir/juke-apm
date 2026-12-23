import React, { useEffect, useMemo, useState } from 'react';
import { KeyboardHeatmap } from '../components/KeyboardHeatmap';
import { ClickSplit } from '../components/KeyCharts';
import { Insights } from '../components/Insights';
import { INK, LinePlot, PLOT } from '../components/charts';
import type { KeyTotals } from '@shared/bridge';
import { aggregateByChampion, overall, trendByDay } from '@shared/metrics/summarize';
import { useMatches } from '../hooks';
import { fmtNum, fmtPct, fmtShortDate } from '../lang';
import { Empty, Figures, Page, Section } from '../components/ui';
import { t } from '@shared/i18n';

export const StatsView = React.memo(function StatsView() {
  const { matches } = useMatches();
  const o = useMemo(() => overall(matches), [matches]);
  const days = useMemo(() => trendByDay(matches), [matches]);
  const champs = useMemo(() => aggregateByChampion(matches), [matches]);
  const [totals, setTotals] = useState<KeyTotals | null>(null);
  useEffect(() => {
    void window.lolapm.keyTotals().then(setTotals);
  }, [matches]);

  if (matches.length === 0)
    return (
      <Page title={t('nav.stats')}>
        <Empty title={t('stats.empty')}>{t('history.empty')}</Empty>
      </Page>
    );

  const eapm = matches.reduce((a, m) => a + m.eapmAvg, 0) / matches.length;
  const time = o.totalMinutes >= 120 ? t('stats.hours', { n: fmtNum(Math.round(o.totalMinutes / 60)) }) : t('stats.minutes', { n: o.totalMinutes });
  const day = (v: unknown) => fmtShortDate(String(v));

  return (
    <Page title={t('nav.stats')} sub={`${matches.length === 1 ? t('history.subOne') : t('history.sub', { n: fmtNum(matches.length) })} · ${time}`}>
      <Figures
        lead
        items={[
          { label: t('stats.apmAvg'), value: fmtNum(Math.round(o.apmAvg)), tone: 'apm' },
          { label: t('stats.apmBest'), value: fmtNum(o.apmBest) },
          { label: t('stats.eapmAvg'), value: fmtNum(Math.round(eapm)), title: t('live.eapmTitle') },
          { label: t('stats.cpsAvg'), value: fmtNum(o.cpsAvg) },
          { label: t('stats.cpsBest'), value: fmtNum(o.cpsBest) },
          { label: t('stats.winRate'), value: o.winRate === null ? '–' : fmtPct(Math.round(o.winRate)) }
        ]}
      />

      {days.length > 1 && (
        <Section title={t('stats.daily')}>
          <LinePlot data={days} x="day" y="apmAvg" name="APM" height={190} fmtX={day} syncId="daily" hideX />
          <p className="chart-label" style={{ marginLeft: PLOT.left }}>CPS</p>
          <LinePlot data={days} x="day" y="cpsAvg" name="CPS" color={INK.plain} height={100} fmtX={day} syncId="daily" />
        </Section>
      )}

      <Insights matches={matches} />

      <Section title={t('stats.byChampion')}>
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
                <td className="num">{fmtNum(c.games)}</td>
                <td className="num">{fmtNum(c.apmAvg)}</td>
                <td className="num">{fmtNum(c.cpsAvg)}</td>
                <td className="num">
                  <span className="win">{c.wins}</span> / <span className="lose">{c.losses}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {totals && totals.games > 0 && (
        <Section title={t('stats.heatmap')}>
          <KeyboardHeatmap keyCounts={totals.keyCounts} />
          <div className="after-keyboard">
            <ClickSplit clicks={totals.clicks} />
          </div>
        </Section>
      )}
    </Page>
  );
});
