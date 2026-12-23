import React, { useMemo } from 'react';
import type { AppState } from '@shared/types';
import { formatDuration } from '@shared/metrics/summarize';
import { gameModeLabel } from '@shared/liveclient/parse';
import { baselineFromSummaries, deltaLabel, moodFor } from '@shared/overlay/motivation';
import { Facts, Page } from '../components/ui';
import { Tape } from '../components/Tape';
import { PermissionBanner } from './Settings';
import { getLiveSamples, useMatches } from '../hooks';
import { fmtNum } from '../lang';
import { t } from '@shared/i18n';

export function LiveView({ state }: { state: AppState | null }) {
  const { matches } = useMatches();
  const baseline = useMemo(() => baselineFromSummaries(matches), [matches]);
  if (!state) return <Page title={t('nav.live')}>{null}</Page>;

  const l = state.live;
  const g = state.liveClient.game;
  const inGame = state.liveClient.inGame;
  const idle = state.hook.state !== 'running';
  const manual = l.recording && l.recordingSource === 'manual';
  const delta = l.recording ? deltaLabel(l.apm60, l.elapsedSec, baseline) : null;
  const above = moodFor(l.apm60, l.elapsedSec, baseline) === 'above';
  const rec = (v: number) => (l.recording ? fmtNum(v) : '–');

  const title = manual ? t('common.manualSession') : inGame ? g?.champion || t('live.inMatch') : t('nav.live');
  const sub = inGame && !manual ? [gameModeLabel(g?.gameMode), formatDuration(g?.gameTime ?? 0), g ? `${g.kills}/${g.deaths}/${g.assists}` : null].filter(Boolean).join(' · ') : undefined;

  const actions = manual ? (
    <button className="btn" onClick={() => void window.lolapm.stopManual()}>
      {t('live.stopManual')}
    </button>
  ) : l.recording ? null : (
    <button className="btn" title={t('live.startManualHint')} onClick={() => void window.lolapm.startManual()}>
      {t('live.startManual')}
    </button>
  );

  return (
    <Page title={title} sub={sub} actions={actions}>
      <PermissionBanner hook={state.hook} />

      <div className={`readout ${state.focusPaused || idle ? 'paused' : ''}`}>
        <div className="readout-apm">
          <div className="readout-num">{l.apm60}</div>
          <div className="readout-label">
            <b>APM</b> {t('live.apmLabel')}
          </div>
        </div>
        <div className="readout-cps">
          <div className="readout-num">{fmtNum(l.cps1)}</div>
          <div className="readout-label">
            <b>CPS</b> {t('live.cpsLabel')}
          </div>
        </div>
      </div>
      <p className="readout-note" title={state.focusPaused ? t('live.focusTitle') : undefined}>
        {state.hook.state === 'no-permission' || state.hook.state === 'error' ? null : state.focusPaused ? (
          t('live.focusPaused', { app: state.focus.app || '?' })
        ) : delta ? (
          <>
            <b className={above ? 'up' : ''}>{delta}</b> {t('live.vsAverage', { n: Math.round(baseline.apmAvg) })}
          </>
        ) : l.recording ? (
          t(baseline.games ? 'live.warming' : 'live.firstMatch')
        ) : (
          t(state.hook.state === 'stopped' ? 'live.subIdle' : 'live.sub')
        )}
      </p>

      <Tape samples={getLiveSamples()} average={baseline.games ? baseline.apmAvg : null} />

      <div className="facts-row">
        <Facts
          title="APM"
          items={[
            { label: t('live.instant'), value: fmtNum(l.apm10) },
            { label: 'EAPM', value: fmtNum(l.eapm60), title: t('live.eapmTitle') },
            { label: t('common.average'), value: rec(l.apmAvg) },
            { label: t('common.peak'), value: rec(l.apmPeak60) }
          ]}
        />
        <Facts
          title="CPS"
          items={[
            { label: t('live.cps5'), value: fmtNum(l.cps5) },
            { label: t('common.average'), value: rec(l.cpsAvg) },
            { label: t('common.peak'), value: rec(l.cpsPeak1) }
          ]}
        />
        <Facts
          title={t('live.session')}
          items={[
            { label: t('common.duration'), value: l.recording ? formatDuration(l.elapsedSec) : '–' },
            { label: t('common.keyPresses'), value: rec(l.totalKeys) },
            { label: t('common.rightClick'), value: rec(l.clicks.right) },
            { label: t('common.leftClick'), value: rec(l.clicks.left) },
            { label: t('common.totalActions'), value: rec(l.totalActions) }
          ]}
        />
      </div>
    </Page>
  );
}
