import { t } from '@shared/i18n';
import React from 'react';
import type { ClickCounts } from '@shared/types';
import { keyDistribution, lolKeyGrid } from '@shared/metrics/summarize';

export function KeyGrid({ keyCounts }: { keyCounts: Record<string, number> }) {
  const grid = lolKeyGrid(keyCounts).slice(0, 14);
  const max = Math.max(1, ...grid.map((k) => k.count));
  return (
    <div className="keygrid">
      {grid.map((k) => (
        <div className="key" key={k.key} title={`${k.pct}%`}>
          <div className="k">{k.key}</div>
          <div className="c">{k.count}</div>
          <i className="fill" style={{ width: `${(k.count / max) * 100}%` }} />
        </div>
      ))}
    </div>
  );
}

export function KeyBars({ keyCounts, limit = 12 }: { keyCounts: Record<string, number>; limit?: number }) {
  const dist = keyDistribution(keyCounts, limit);
  if (dist.length === 0) return <div className="empty">{t('keys.none')}</div>;
  const max = dist[0].count;
  return (
    <div className="bars">
      {dist.map((k) => (
        <div className="bar" key={k.key}>
          <span>{k.key}</span>
          <div className="track">
            <i style={{ width: `${(k.count / max) * 100}%` }} />
          </div>
          <span className="n">
            {k.count} · {k.pct}%
          </span>
        </div>
      ))}
    </div>
  );
}

export function ClickSplit({ clicks }: { clicks: ClickCounts }) {
  const total = clicks.left + clicks.right + clicks.middle + clicks.other || 1;
  const pct = (n: number) => Math.round((n / total) * 100);
  return (
    <div className="bars">
      {[
        [t('keys.rightMove'), clicks.right],
        [t('common.leftClick'), clicks.left],
        [t('keys.middleClick'), clicks.middle]
      ].map(([name, n]) => (
        <div className="bar" key={String(name)} style={{ gridTemplateColumns: '130px 1fr 90px' }}>
          <span>{name}</span>
          <div className="track">
            <i style={{ width: `${pct(Number(n))}%`, background: 'linear-gradient(90deg, var(--blue), #7cc1ff)' }} />
          </div>
          <span className="n">
            {n} · {pct(Number(n))}%
          </span>
        </div>
      ))}
    </div>
  );
}
