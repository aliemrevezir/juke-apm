import React from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import type { AppState } from '@shared/types';
import { formatDuration } from '@shared/metrics/summarize';
import { gameModeLabel } from '@shared/liveclient/parse';
import { Card, ChartTip } from '../components/ui';
import { PermissionBanner } from './Settings';
import { getLiveSamples } from '../hooks';
import { t } from '@shared/i18n';

export function LiveView({ state }: { state: AppState | null }) {
  if (!state) return <div className="empty">{t('common.loading')}</div>;
  const samples = getLiveSamples();
  const l = state.live;
  const g = state.liveClient.game;
  const inGame = state.liveClient.inGame;

  return (
    <div>
      <h1>{t('nav.live')}</h1>
      <p className="sub">{t(state.hook.state === 'stopped' ? 'live.subIdle' : 'live.sub')}</p>

      <PermissionBanner hook={state.hook} />

      <div className="row" style={{ marginBottom: 16 }}>
        <span className="chip">
          <span className={`dot ${inGame ? 'ok' : ''}`} />
          {inGame ? (
            <>
              {t('live.inMatch')} · <b>{g?.champion || '…'}</b> · {gameModeLabel(g?.gameMode)} · {formatDuration(g?.gameTime ?? 0)}
              {g ? ` · ${g.kills}/${g.deaths}/${g.assists}` : ''}
            </>
          ) : (
            t('live.noMatch')
          )}
        </span>
        <span className="chip">
          <span className={`dot ${l.recording ? 'rec' : ''}`} />
          {l.recording ? (
            <>
              {t('live.recording', { source: t(l.recordingSource === 'auto' ? 'status.rec.match' : 'status.rec.manual') })} · <b>{formatDuration(l.elapsedSec)}</b>
            </>
          ) : (
            t('live.notRecording')
          )}
        </span>
        {state.focusPaused && (
          <span className="chip" title={t('live.focusTitle')}>
            <span className="dot warn" />
            {t('live.focusPaused', { app: state.focus.app || '?' })}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {l.recording && l.recordingSource === 'manual' ? (
          <button className="btn" onClick={() => void window.lolapm.stopManual()}>
            {t('live.stopManual')}
          </button>
        ) : (
          <button className="btn primary" disabled={l.recording} title={l.recording ? t('live.startManualBusy') : t('live.startManualHint')} onClick={() => void window.lolapm.startManual()}>
            {t('live.startManual')}
          </button>
        )}
      </div>

      <div className="grid cols-2">
        <div className="card hero gold">
          <div className="label">{t('live.apmLabel')}</div>
          <div className="value">
            {l.apm60}
            <span className="unit">{t('live.apmUnit')}</span>
          </div>
          <div className="subs">
            <span>
              {t('live.instant')} <b>{l.apm10}</b>
            </span>
            <span title={t('live.eapmTitle')}>
              EAPM <b>{l.eapm60}</b>
            </span>
            <span>
              {t('common.average')} <b>{l.recording ? l.apmAvg : '–'}</b>
            </span>
            <span>
              {t('common.peak')} <b>{l.recording ? l.apmPeak60 : '–'}</b>
            </span>
          </div>
        </div>
        <div className="card hero blue">
          <div className="label">{t('live.cpsLabel')}</div>
          <div className="value">
            {l.cps1}
            <span className="unit">{t('live.cpsUnit')}</span>
          </div>
          <div className="subs">
            <span>
              {t('live.cps5')} <b>{l.cps5}</b>
            </span>
            <span>
              {t('common.average')} <b>{l.recording ? l.cpsAvg : '–'}</b>
            </span>
            <span>
              {t('common.peak')} <b>{l.recording ? l.cpsPeak1 : '–'}</b>
            </span>
          </div>
        </div>
      </div>

      <h2>{t('live.last3')}</h2>
      <div className="card" style={{ height: 200, padding: '12px 8px 4px' }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={samples} margin={{ top: 4, right: 10, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="gApm" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f0c96a" stopOpacity={0.5} />
                <stop offset="100%" stopColor="#f0c96a" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gCps" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3fa0ff" stopOpacity={0.5} />
                <stop offset="100%" stopColor="#3fa0ff" stopOpacity={0} />
              </linearGradient>
            </defs>
            <YAxis yAxisId="apm" stroke="#8b96a8" fontSize={11} width={36} />
            <YAxis yAxisId="cps" orientation="right" stroke="#8b96a8" fontSize={11} width={30} />
            <Tooltip content={<ChartTip fmt={() => t('live.tipNow')} />} />
            <Area yAxisId="apm" type="monotone" dataKey="apm" name={t('live.seriesApm')} stroke="#f0c96a" fill="url(#gApm)" isAnimationActive={false} />
            <Area yAxisId="cps" type="monotone" dataKey="cps" name="CPS" stroke="#3fa0ff" fill="url(#gCps)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <h2>{t('live.session')}</h2>
      <div className="grid cols-5">
        <Card label={t('common.duration')} value={l.recording ? formatDuration(l.elapsedSec) : '–'} />
        <Card label={t('common.totalActions')} value={l.recording ? l.totalActions : '–'} />
        <Card label={t('common.keyPresses')} value={l.recording ? l.totalKeys : '–'} />
        <Card label={t('common.rightClick')} value={l.recording ? l.clicks.right : '–'} />
        <Card label={t('common.leftClick')} value={l.recording ? l.clicks.left : '–'} />
      </div>
    </div>
  );
}
