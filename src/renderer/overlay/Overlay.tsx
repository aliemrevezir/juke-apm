import { useEffect, useMemo, useRef, useState } from 'react';
import type { MatchSummary } from '@shared/types';
import { RecordTracker, baselineFromSummaries, deltaLabel, moodFor, type Baseline, type RecordState } from '@shared/overlay/motivation';
import { useAppState } from '../hooks';
import { t } from '@shared/i18n';
import { useLang } from '../lang';

/**
 * Oyun içi overlay içeriği: anlık APM (60 sn), EAPM, CPS; ortalamanın üstündeyse yeşil,
 * kişisel rekor geçilince "Zirve!" şeridi. Tıklanmaz, odak almaz; görünürlüğü ana süreç yönetir.
 */
export function Overlay() {
  const state = useAppState();
  useLang(state?.settings.language);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  useEffect(() => {
    const reload = () => void window.lolapm.listMatches().then(setMatches);
    reload();
    return window.lolapm.onMatchesChanged(reload);
  }, []);
  const baseline: Baseline = useMemo(() => baselineFromSummaries(matches), [matches]);

  const tracker = useRef<RecordTracker | null>(null);
  const wasRecording = useRef(false);
  const [record, setRecord] = useState<RecordState>({ best: baseline.apmBest, show: false, isNew: false });

  useEffect(() => {
    if (!state) return;
    const live = state.live;
    if (!tracker.current) tracker.current = new RecordTracker(baseline);
    // Yeni oturum başladı: tabanı (yeni maç dahil) yeniden al
    if (live.recording && !wasRecording.current) tracker.current.reset(baseline);
    wasRecording.current = live.recording;
    setRecord(tracker.current.update(live.apm60, live.elapsedSec, Date.now()));
  }, [state, baseline]);

  if (!state) return null;
  const live = state.live;
  const mood = moodFor(live.apm60, live.elapsedSec, baseline);
  const delta = deltaLabel(live.apm60, live.elapsedSec, baseline);

  return (
    <div className={`ov ${mood === 'above' ? 'ov-above' : ''} ${record.show ? 'ov-record' : ''}`}>
      <div className="ov-main">
        <div className="ov-apm">
          <span className="ov-num">{live.apm60}</span>
          <span className="ov-unit">APM</span>
        </div>
        <div className="ov-side">
          {delta ? <span className={`ov-delta ${mood === 'above' ? 'up' : ''}`}>{delta}</span> : <span className="ov-delta muted">{baseline.games ? t('overlay.warming') : t('overlay.firstMatch')}</span>}
          {baseline.games ? <span className="ov-base">{t('overlay.avg', { n: Math.round(baseline.apmAvg) })}</span> : null}
        </div>
      </div>
      <div className="ov-row">
        <span>
          <b>{live.eapm60}</b> EAPM
        </span>
        <span>
          <b>{live.cps1}</b> CPS
        </span>
        <span>
          <b>{live.apmPeak60}</b> {t('overlay.peak')}
        </span>
      </div>
      {record.show ? (
        <div className="ov-banner">
          {t('overlay.record')} <b>{record.best}</b> APM
        </div>
      ) : state.focusPaused ? (
        <div className="ov-banner ov-paused">{t('overlay.paused')}</div>
      ) : null}
    </div>
  );
}
