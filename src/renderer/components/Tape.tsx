import React, { useState } from 'react';
import type { LiveSample } from '../hooks';
import { t } from '@shared/i18n';
import { fmtNum } from '../lang';

const SLOTS = 180;

/**
 * The last three minutes, one bar per second, newest on the right. Bars above the player's own average are lit.
 * The time scale is fixed: a session that has just started fills in from the right instead of stretching.
 */
export function Tape({ samples, average }: { samples: LiveSample[]; average: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const apmTop = Math.max(60, average ? average * 1.4 : 0, ...samples.map((s) => s.apm)) * 1.05;
  const cpsTop = Math.max(4, ...samples.map((s) => s.cps));
  const offset = SLOTS - samples.length;
  const picked = hover !== null ? samples[hover - offset] : undefined;

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(SLOTS - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * SLOTS))));
  };

  const bars = (pick: (s: LiveSample) => number, top: number, cls: (s: LiveSample) => string) =>
    samples.map((s, i) => {
      const h = Math.max(1, (pick(s) / top) * 100);
      return <rect key={s.i} x={offset + i + 0.17} y={100 - h} width={0.66} height={h} className={`${cls(s)} ${hover === offset + i ? 'at' : ''}`} />;
    });

  return (
    <div className="tape">
      <div className="tape-head">
        <h2>{t('live.last3')}</h2>
        <span className="tape-read">
          {picked ? (
            <>
              {hover === SLOTS - 1 ? t('live.tipNow') : t('live.ago', { n: SLOTS - 1 - hover! })} · <b>{fmtNum(picked.apm)}</b> APM · <b>{fmtNum(picked.cps)}</b> CPS
            </>
          ) : average ? (
            <>
              <i className="swatch" />
              {t('live.aboveAverage')}
            </>
          ) : null}
        </span>
      </div>
      <div className="tape-plot" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <div className="tape-band">
          <svg className="tape-apm" viewBox={`0 0 ${SLOTS} 100`} preserveAspectRatio="none" role="img" aria-label={t('live.seriesApm')}>
            {bars((s) => s.apm, apmTop, (s) => (!average || s.apm >= average ? 'lit' : 'dim'))}
          </svg>
          {average ? (
            <div className="tape-avg" style={{ bottom: `${(average / apmTop) * 100}%` }}>
              <span>{t('overlay.avg', { n: Math.round(average) })}</span>
            </div>
          ) : null}
        </div>
        <svg className="tape-cps" viewBox={`0 0 ${SLOTS} 100`} preserveAspectRatio="none" role="img" aria-label="CPS">
          {bars((s) => s.cps, cpsTop, () => 'dim')}
        </svg>
        <span className="tape-tag">CPS</span>
      </div>
      <div className="tape-axis">
        <span>{t('live.minAgo', { n: 3 })}</span>
        <span>{t('live.minAgo', { n: 2 })}</span>
        <span>{t('live.minAgo', { n: 1 })}</span>
        <span>{t('live.tipNow')}</span>
      </div>
    </div>
  );
}
