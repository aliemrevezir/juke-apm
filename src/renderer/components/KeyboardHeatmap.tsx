import { t } from '@shared/i18n';
import React from 'react';
import type { ClickCounts } from '@shared/types';

/** ANSI düzeni; etiketler keymap.ts'deki keyLabel çıktısıyla aynı olmalı */
const ROWS: Array<Array<[label: string, width?: number, show?: string]>> = [
  [['Escape', 1.3, 'Esc'], ['F1'], ['F2'], ['F3'], ['F4'], ['F5'], ['F6'], ['F7'], ['F8'], ['F9'], ['F10'], ['F11'], ['F12']],
  [['`'], ['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7'], ['8'], ['9'], ['0'], ['-'], ['='], ['Backspace', 2, '⌫']],
  [['Tab', 1.5], ['Q'], ['W'], ['E'], ['R'], ['T'], ['Y'], ['U'], ['I'], ['O'], ['P'], ['['], [']'], ['\\', 1.5]],
  [['CapsLock', 1.8, 'Caps'], ['A'], ['S'], ['D'], ['F'], ['G'], ['H'], ['J'], ['K'], ['L'], [';'], ["'"], ['Enter', 2.2, '⏎']],
  [['Shift', 2.4, '⇧'], ['Z'], ['X'], ['C'], ['V'], ['B'], ['N'], ['M'], [','], ['.'], ['/'], ['Shift R', 2.6, '⇧']],
  [['Ctrl', 1.5], ['Alt', 1.3], ['Cmd', 1.5], ['Space', 6.2, '␣'], ['Cmd R', 1.5, 'Cmd'], ['Alt R', 1.3, 'Alt'], ['←'], ['↑'], ['↓'], ['→']]
];

function heat(count: number, max: number): string {
  if (count <= 0 || max <= 0) return 'transparent';
  const k = Math.sqrt(count / max); // düşük değerler de görünsün
  return `rgba(240, 201, 106, ${0.12 + 0.78 * k})`;
}

export function KeyboardHeatmap({ keyCounts, clicks }: { keyCounts: Record<string, number>; clicks?: ClickCounts }) {
  const max = Math.max(1, ...Object.values(keyCounts));
  const total = Object.values(keyCounts).reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="heatmap">
      {ROWS.map((row, ri) => (
        <div className="hm-row" key={ri}>
          {row.map(([label, w = 1, show]) => {
            const c = keyCounts[label] ?? 0;
            return (
              <div className="hm-key" key={label} style={{ flex: `${w} 0 0`, background: heat(c, max) }} title={`${label}: ${c} (${Math.round((c / total) * 1000) / 10}%)`}>
                <span className="hm-label" style={{ color: c / max > 0.45 ? '#1a1407' : 'var(--text)' }}>
                  {show ?? label}
                </span>
                {c > 0 && <span className="hm-count" style={{ color: c / max > 0.45 ? '#3a2d0b' : 'var(--muted)' }}>{c}</span>}
              </div>
            );
          })}
        </div>
      ))}
      {clicks && (
        <div className="hm-row hm-mouse">
          {[
            [t('common.leftClick'), clicks.left],
            [t('heatmap.middle'), clicks.middle],
            [t('common.rightClick'), clicks.right]
          ].map(([name, n]) => {
            const m = Math.max(1, clicks.left, clicks.right, clicks.middle);
            return (
              <div className="hm-key" key={String(name)} style={{ flex: '1 0 0', background: heat(Number(n), m).replace('240, 201, 106', '63, 160, 255') }}>
                <span className="hm-label">{name}</span>
                <span className="hm-count" style={{ color: 'var(--muted)' }}>{n}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
