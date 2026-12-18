import React, { useEffect, useState } from 'react';
import { useAppState } from './hooks';
import { LiveView } from './views/Live';
import { HistoryView } from './views/History';
import { StatsView } from './views/Stats';
import { SettingsView } from './views/Settings';
import type { Toast } from '../preload/index';
import { t, type MessageKey } from '@shared/i18n';
import { useLang } from './lang';
import { UpdateBanner, useUpdateStatus } from './components/Update';

type Tab = 'live' | 'history' | 'stats' | 'settings';

const TABS: Array<{ id: Tab; label: MessageKey; icon: string }> = [
  { id: 'live', label: 'nav.live', icon: '◉' },
  { id: 'history', label: 'nav.history', icon: '☰' },
  { id: 'stats', label: 'nav.stats', icon: '▤' },
  { id: 'settings', label: 'nav.settings', icon: '⚙' }
];

export function App() {
  const [tab, setTab] = useState<Tab>('live');
  const state = useAppState();
  useLang(state?.settings.language);
  const [toasts, setToasts] = useState<Array<Toast & { id: number }>>([]);
  const update = useUpdateStatus();

  useEffect(() => {
    let n = 0;
    return window.lolapm.onToast((t) => {
      const id = ++n;
      setToasts((ts) => [...ts, { ...t, id }]);
      setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 6000);
    });
  }, []);

  const hook = state?.hook;
  const hookDot = hook?.state === 'running' ? 'ok' : hook?.state === 'no-permission' ? 'warn' : hook?.state === 'error' ? 'bad' : '';
  const inGame = state?.liveClient.inGame;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          Juke APM
          <b className="beta" title={t('brand.betaTitle')}>
            {t('brand.beta')}
          </b>
          <span>{t('brand.tagline')}</span>
        </div>
        <nav className="nav">
          {TABS.map((tb) => (
            <button key={tb.id} className={tab === tb.id ? 'active' : ''} onClick={() => setTab(tb.id)}>
              <span style={{ width: 16, textAlign: 'center' }}>{tb.icon}</span>
              {t(tb.label)}
            </button>
          ))}
        </nav>
        <div className="footer">
          <div>
            <span className={`dot ${hookDot}`} />
            {t('status.listener', {
              value: t(hook?.state === 'running' ? 'status.listener.on' : hook?.state === 'no-permission' ? 'status.listener.noPermission' : hook?.state === 'error' ? 'status.listener.error' : 'status.listener.off')
            })}
          </div>
          <div>
            <span className={`dot ${inGame ? 'ok' : ''}`} />
            {t('status.game', { value: inGame ? `${t('status.game.inMatch')}${state?.liveClient.game?.champion ? ` · ${state.liveClient.game.champion}` : ''}` : t('status.game.none') })}
          </div>
          <div>
            <span className={`dot ${state?.live.recording ? 'rec' : ''}`} />
            {t('status.rec', { value: t(state?.live.recording ? (state.live.recordingSource === 'auto' ? 'status.rec.match' : 'status.rec.manual') : 'status.rec.none') })}
          </div>
        </div>
      </aside>
      <main className="main">
        <UpdateBanner status={update} />
        {tab === 'live' && <LiveView state={state} />}
        {tab === 'history' && <HistoryView />}
        {tab === 'stats' && <StatsView />}
        {tab === 'settings' && <SettingsView state={state} />}
      </main>
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
