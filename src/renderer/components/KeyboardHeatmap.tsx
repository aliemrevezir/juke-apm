import React from 'react';
import { fmtNum, fmtPct } from '../lang';

/** ANSI düzeni; etiketler keymap.ts'deki keyLabel çıktısıyla aynı olmalı */
const ROWS: Array<Array<[label: string, width?: number, show?: string]>> = [
  [['Escape', 1.3, 'Esc'], ['F1'], ['F2'], ['F3'], ['F4'], ['F5'], ['F6'], ['F7'], ['F8'], ['F9'], ['F10'], ['F11'], ['F12']],
  [['`'], ['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7'], ['8'], ['9'], ['0'], ['-'], ['='], ['Backspace', 2, '⌫']],
  [['Tab', 1.5], ['Q'], ['W'], ['E'], ['R'], ['T'], ['Y'], ['U'], ['I'], ['O'], ['P'], ['['], [']'], ['\\', 1.5]],
  [['CapsLock', 1.8, 'Caps'], ['A'], ['S'], ['D'], ['F'], ['G'], ['H'], ['J'], ['K'], ['L'], [';'], ["'"], ['Enter', 2.2, '⏎']],
  [['Shift', 2.4, '⇧'], ['Z'], ['X'], ['C'], ['V'], ['B'], ['N'], ['M'], [','], ['.'], ['/'], ['Shift R', 2.6, '⇧']],
  [['Ctrl', 1.5], ['Alt', 1.3], ['Cmd', 1.5], ['Space', 6.2], ['Cmd R', 1.5, 'Cmd'], ['Alt R', 1.3, 'Alt'], ['←'], ['↑'], ['↓'], ['→']]
];

/** Square root, so rarely used keys stay visible next to Q and W */
const heat = (count: number, max: number) => (count > 0 ? 0.14 + 0.78 * Math.sqrt(count / max) : 0);

export function KeyboardHeatmap({ keyCounts }: { keyCounts: Record<string, number> }) {
  const max = Math.max(1, ...Object.values(keyCounts));
  const total = Object.values(keyCounts).reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="keyboard">
      {ROWS.map((row, ri) => (
        <div className="kb-row" key={ri}>
          {row.map(([label, w = 1, show]) => {
            const c = keyCounts[label] ?? 0;
            const a = heat(c, max);
            return (
              <div className={`kb-key ${a > 0.58 ? 'hot' : c > 0 ? 'warm' : ''}`} key={label} style={{ flex: `${w} 0 0`, background: a ? `rgba(242, 193, 75, ${a.toFixed(2)})` : undefined }} title={`${label}: ${fmtNum(c)} (${fmtPct(Math.round((c / total) * 1000) / 10)})`}>
                <span>{show ?? label}</span>
                {c > 0 && <small>{fmtNum(c)}</small>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
