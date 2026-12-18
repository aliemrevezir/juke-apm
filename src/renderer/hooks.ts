import { useEffect, useState } from 'react';
import type { AppState, MatchSummary } from '@shared/types';

export interface LiveSample {
  i: number;
  apm: number;
  cps: number;
}

/** Sekme değişince sıfırlanmasın diye modül düzeyinde tutulan son 3 dakikalık örnekler (1 sn aralıkla) */
const liveSamples: LiveSample[] = [];
let lastSampleAt = 0;
let sampleCounter = 0;

function recordSample(s: AppState): void {
  const now = Date.now();
  if (now - lastSampleAt < 1000) return;
  lastSampleAt = now;
  liveSamples.push({ i: ++sampleCounter, apm: s.live.apm10, cps: s.live.cps1 });
  if (liveSamples.length > 180) liveSamples.splice(0, liveSamples.length - 180);
}

export function getLiveSamples(): LiveSample[] {
  return liveSamples.slice();
}

export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null);
  useEffect(() => {
    let alive = true;
    void window.lolapm.getState().then((s) => {
      if (!alive) return;
      recordSample(s);
      setState(s);
    });
    const off = window.lolapm.onState((s) => {
      if (!alive) return;
      recordSample(s);
      setState(s);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);
  return state;
}

export function useMatches(): { matches: MatchSummary[]; reload: () => void } {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const reload = () => void window.lolapm.listMatches().then(setMatches);
  useEffect(() => {
    reload();
    return window.lolapm.onMatchesChanged(reload);
  }, []);
  return { matches, reload };
}

export { fmtDate } from './lang';
