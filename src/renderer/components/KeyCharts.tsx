import { t } from '@shared/i18n';
import React from 'react';
import type { ClickCounts } from '@shared/types';
import { keyDistribution } from '@shared/metrics/summarize';
import { fmtNum, fmtPct } from '../lang';

function Bars({ rows, tone }: { rows: Array<{ name: string; count: number; pct: number; share: number }>; tone: 'apm' | 'plain' }) {
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.name}>
          <span>{r.name}</span>
          <div className="track">
            <i className={tone} style={{ width: `${r.share * 100}%` }} />
          </div>
          <b>{fmtNum(r.count)}</b>
          <span className="pct">{fmtPct(Math.round(r.pct))}</span>
        </div>
      ))}
    </div>
  );
}

export function KeyBars({ keyCounts, limit = 8 }: { keyCounts: Record<string, number>; limit?: number }) {
  const dist = keyDistribution(keyCounts, limit);
  if (dist.length === 0) return <p className="note">{t('keys.none')}</p>;
  return <Bars tone="apm" rows={dist.map((k) => ({ name: k.key, count: k.count, pct: k.pct, share: k.count / dist[0].count }))} />;
}

export function ClickSplit({ clicks }: { clicks: ClickCounts }) {
  const total = clicks.left + clicks.right + clicks.middle + clicks.other || 1;
  const rows: Array<[string, number]> = [
    [t('keys.rightMove'), clicks.right],
    [t('common.leftClick'), clicks.left],
    [t('keys.middleClick'), clicks.middle]
  ];
  return <Bars tone="plain" rows={rows.map(([name, count]) => ({ name, count, pct: (count / total) * 100, share: count / total }))} />;
}
