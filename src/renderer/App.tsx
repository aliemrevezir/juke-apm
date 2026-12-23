import React, { useEffect, useState } from 'react';
import { useAppState } from './hooks';
import { LiveView } from './views/Live';
import { HistoryView } from './views/History';
import { StatsView } from './views/Stats';
import { SettingsView } from './views/Settings';
import type { Toast } from '@shared/bridge';
import type { AppState } from '@shared/types';
import { t, type MessageKey } from '@shared/i18n';
import { formatDuration } from '@shared/metrics/summarize';
import { useLang } from './lang';
import { UpdateBanner, useUpdateStatus } from './components/Update';
import { HistoryIcon, LiveIcon, Mark, SettingsIcon, StatsIcon } from './components/icons';

type Tab = 'live' | 'history' | 'stats' | 'settings';

const TABS: Array<{ id: Tab; label: MessageKey; icon: () => React.JSX.Element }> = [
  { id: 'live', label: 'nav.live', icon: LiveIcon },
  { id: 'history', label: 'nav.history', icon: HistoryIcon },
  { id: 'stats', label: 'nav.stats', icon: StatsIcon },
  { id: 'settings', label: 'nav.settings', icon: SettingsIcon }
];

const TOAST_MS = 6000;
const TOAST_EXIT_MS = 200;

/** The one thing worth knowing right now: a problem first, then the recording, then the wait for a match. */
function statusOf(state: AppState | null): { tone: string; title: string; detail?: string } {
  if (!state) return { tone: '', title: t('common.loading') };
  const { hook, live, liveClient } = state;
  if (hook.state === 'no-permission') return { tone: 'bad', title: t('status.noPermission') };
  if (hook.state === 'error') return { tone: 'bad', title: t('status.error') };
  if (live.recording) {
    const name = live.recordingSource === 'manual' ? t('common.manualSession') : liveClient.game?.champion;
    return { tone: 'rec', title: t('status.recording'), detail: [name, formatDuration(live.elapsedSec)].filter(Boolean).join(' · ') };
  }
  if (liveClient.inGame) return { tone: 'ok', title: t('live.inMatch'), detail: liveClient.game?.champion ?? undefined };
  return { tone: '', title: t('status.waiting') };
}

export function App() {
  const [tab, setTab] = useState<Tab>('live');
  const state = useAppState();
  useLang(state?.settings.language);
  const [toasts, setToasts] = useState<Array<Toast & { id: number; leaving?: boolean }>>([]);
  const update = useUpdateStatus();

  useEffect(() => {
    let n = 0;
    return window.lolapm.onToast((toast) => {
      const id = ++n;
      setToasts((ts) => [...ts, { ...toast, id }]);
      setTimeout(() => setToasts((ts) => ts.map((x) => (x.id === id ? { ...x, leaving: true } : x))), TOAST_MS);
      setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), TOAST_MS + TOAST_EXIT_MS);
    });
  }, []);

  const status = statusOf(state);

  return (
    <div className="app">
      <aside className="sidebar" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region>
          <Mark />
          Juke APM
          <span title={t('brand.betaTitle')}>{t('brand.beta')}</span>
        </div>
        <nav className="nav">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
              <Icon />
              {t(label)}
            </button>
          ))}
        </nav>
        <div className="status">
          <span className={`dot ${status.tone}`} />
          <div>
            {status.title}
            {status.detail && <small>{status.detail}</small>}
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
      <div className="toasts" role="status">
        {toasts.map((x) => (
          <div key={x.id} className={`toast ${x.kind} ${x.leaving ? 'leaving' : ''}`}>
            {x.text}
          </div>
        ))}
      </div>
    </div>
  );
}
