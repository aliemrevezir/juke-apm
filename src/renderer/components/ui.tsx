import React from 'react';

export function Card({ label, value, unit, children, className = '' }: { label: string; value?: React.ReactNode; unit?: string; children?: React.ReactNode; className?: string }) {
  return (
    <div className={`card ${className}`}>
      <div className="label">{label}</div>
      {value !== undefined && (
        <div className="value">
          {value}
          {unit && <span className="unit"> {unit}</span>}
        </div>
      )}
      {children}
    </div>
  );
}

export function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <i />
    </div>
  );
}

export function ChartTip({ active, payload, label, fmt }: { active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: unknown; fmt?: (l: unknown) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tip">
      <div style={{ color: 'var(--muted)', marginBottom: 4 }}>{fmt ? fmt(label) : String(label)}</div>
      {payload.map((p) => (
        <div key={p.name} style={{ color: p.color }}>
          {p.name}: <b>{p.value}</b>
        </div>
      ))}
    </div>
  );
}
