import React from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtNum, fmtPct } from '../lang';

/** Same values as the custom properties in styles.css (SVG attributes cannot read them everywhere) */
export const INK = {
  apm: '#f2c14b',
  plain: '#a5a5aa',
  win: '#62acff',
  lose: '#ff6f66',
  grid: 'rgba(255,255,255,0.07)',
  tick: '#8e8e94'
};

/** Plot insets shared by stacked charts, so their time axes line up */
export const PLOT = { left: 40, right: 12 };

export const axis = { stroke: INK.tick, fontSize: 11, tickLine: false, axisLine: false } as const;

export function ChartTip({ active, payload, label, fmt }: { active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: unknown; fmt?: (l: unknown) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tip">
      <div className="tip-label">{fmt ? fmt(label) : String(label)}</div>
      {payload.map((p) => (
        <div key={p.name}>
          <b>{fmtNum(p.value)}</b> {p.name}
        </div>
      ))}
    </div>
  );
}

/** One series, one scale. Two measures get two charts instead of two axes. */
export function LinePlot({ data, x, y, name, color = INK.apm, height, fmtX, domain, percent = false, reference, syncId, hideX = false }: { data: object[]; x: string; y: string; name: string; color?: string; height: number; fmtX?: (v: unknown) => string; domain?: [number, number]; percent?: boolean; reference?: number; syncId?: string; hideX?: boolean }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} syncId={syncId} margin={{ top: 8, right: PLOT.right, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={INK.grid} vertical={false} />
          <XAxis dataKey={x} {...axis} hide={hideX} tickFormatter={fmtX} minTickGap={36} padding={{ left: 6, right: 6 }} />
          <YAxis {...axis} width={PLOT.left} domain={domain ?? [0, 'auto']} tickCount={height < 120 ? 3 : 5} tickFormatter={percent ? fmtPct : fmtNum} />
          {reference !== undefined && <ReferenceLine y={reference} stroke="rgba(255,255,255,0.28)" strokeDasharray="3 4" />}
          <Tooltip cursor={{ stroke: 'rgba(255,255,255,0.2)' }} content={<ChartTip fmt={fmtX} />} />
          <Line type="linear" dataKey={y} name={name} stroke={color} strokeWidth={2} strokeLinejoin="round" dot={data.length <= 14 ? { r: 2.5, fill: color, strokeWidth: 0 } : false} activeDot={{ r: 4, strokeWidth: 0 }} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
