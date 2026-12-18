import React, { useEffect, useState } from 'react';
import { updateStatusText, useUpdateStatus } from '../components/Update';
import type { AppState, HookStatus, Settings } from '@shared/types';
import { LANGS, isLang, t } from '@shared/i18n';
import { Switch } from '../components/ui';
import type { AppInfo } from '../../preload/index';

/** Dinleyici durumunun seçili dildeki açıklaması */
function hookMessage(hook: HookStatus): string {
  if (hook.state === 'no-permission') return t(hook.code === 'need-accessibility' ? 'hook.needAccessibility' : 'hook.needPermissions');
  if (hook.state === 'error') return hook.code === 'load-failed' ? t('hook.loadFailed', { detail: hook.message }) : hook.message;
  return '';
}

export function PermissionBanner({ hook }: { hook: HookStatus }) {
  if (hook.state === 'stopped') return null;
  if (hook.state === 'running') {
    if (hook.eventsSeen) return null;
    return (
      <div className="banner warn">
        <p>
          <b>{t('hook.noEvents')}</b>
          {t('hook.noEventsHint')}
        </p>
        <button className="btn sm" onClick={() => void window.lolapm.openPermissionSettings('input')}>
          {t('btn.inputMonitoringSetting')}
        </button>
        <button className="btn sm" onClick={() => void window.lolapm.restartHook()}>
          {t('btn.restartListener')}
        </button>
      </div>
    );
  }
  return (
    <div className={`banner ${hook.state === 'error' ? 'bad' : 'warn'}`}>
      <p>
        <b>{hook.state === 'error' ? t('hook.errorTitle') : t('hook.permissionTitle')}</b>
        {hookMessage(hook)}
      </p>
      <button className="btn sm" onClick={() => void window.lolapm.openPermissionSettings('input')}>
        {t('btn.inputMonitoringSetting')}
      </button>
      <button className="btn sm" onClick={() => void window.lolapm.openPermissionSettings('accessibility')}>
        {t('btn.accessibilitySetting')}
      </button>
      <button className="btn sm primary" onClick={() => void window.lolapm.restartHook()}>
        {t('btn.restartListener')}
      </button>
    </div>
  );
}

function overlayHotkeyNote(info: AppInfo | null): string {
  const hk = info?.overlayHotkey;
  if (!hk) return '';
  return hk.registered ? t('settings.hotkeyOn', { key: hk.label }) : t('settings.hotkeyTaken', { key: hk.label });
}

function hookStateText(state: AppState | null, isMac: boolean): string {
  switch (state?.hook.state) {
    case 'running':
      return isMac ? t('settings.runningMac') : t('settings.runningOther');
    case 'stopped':
      return t('hookState.stopped');
    case 'no-permission':
      return t('hookState.noPermission');
    case 'error':
      return t('hookState.error');
    default:
      return '';
  }
}

export function SettingsView({ state }: { state: AppState | null }) {
  const [s, setS] = useState<Settings | null>(state?.settings ?? null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const update = useUpdateStatus();
  // Bilgi gelene kadar mac varsay (mevcut davranış); Windows'ta macOS'a özel satırlar gizlenir
  const isMac = (info?.platform ?? 'darwin') === 'darwin';
  useEffect(() => {
    void window.lolapm.getSettings().then(setS);
    void window.lolapm.appInfo().then(setInfo);
    return window.lolapm.onSettingsChanged(setS);
  }, []);
  if (!s) return <div className="empty">{t('common.loading')}</div>;
  const set = (patch: Partial<Settings>) => void window.lolapm.updateSettings(patch).then(setS);

  return (
    <div>
      <h1>{t('nav.settings')}</h1>
      <p className="sub">{t('settings.sub')}</p>
      {state && <PermissionBanner hook={state.hook} />}

      <div className="card">
        <Row title={t('settings.language')} desc={t('settings.languageDesc')}>
          <select
            value={s.language}
            aria-label={t('settings.language')}
            onChange={(e) => {
              if (isLang(e.target.value)) set({ language: e.target.value });
            }}
          >
            {LANGS.map((l) => (
              <option key={l} value={l}>
                {t(l === 'en' ? 'lang.en' : 'lang.tr')}
              </option>
            ))}
          </select>
        </Row>
        <Row title={t('settings.autoRecord')} desc={t('settings.autoRecordDesc')}>
          <Switch on={s.autoRecord} onChange={(v) => set({ autoRecord: v })} />
        </Row>
        <Row title={t('settings.listenAlways')} desc={t('settings.listenAlwaysDesc')}>
          <Switch on={s.listenAlways} onChange={(v) => set({ listenAlways: v })} />
        </Row>
        <Row title={t('settings.countModifiers')} desc={t('settings.countModifiersDesc')}>
          <Switch on={s.countModifiers} onChange={(v) => set({ countModifiers: v })} />
        </Row>
        <Row title={t('settings.tray')} desc={t('settings.trayDesc')}>
          <Switch on={s.keepRunningInTray} onChange={(v) => set({ keepRunningInTray: v })} />
        </Row>
        <Row title={t('settings.focusFilter')} desc={t('settings.focusFilterDesc')}>
          <Switch on={s.focusFilter} onChange={(v) => set({ focusFilter: v })} />
        </Row>
        <Row title={t('settings.overlay')} desc={t('settings.overlayDesc', { hotkey: overlayHotkeyNote(info) })}>
          <Switch on={s.overlay} onChange={(v) => set({ overlay: v })} />
        </Row>
        <Row title={t('settings.analytics')} desc={t('settings.analyticsDesc')}>
          <Switch on={s.analytics} onChange={(v) => set({ analytics: v })} />
        </Row>
        <Row title={t('settings.launchAtLogin')} desc={isMac ? t('settings.launchAtLoginMac') : t('settings.launchAtLoginOther')}>
          <Switch on={s.launchAtLogin} onChange={(v) => set({ launchAtLogin: v })} />
        </Row>
        <Row title={t('settings.minSession')} desc={t('settings.minSessionDesc')}>
          <input type="number" min={0} step={10} value={s.minSessionSec} onChange={(e) => set({ minSessionSec: Math.max(0, Number(e.target.value) || 0) })} />
        </Row>
      </div>

      <h2>{t('settings.listener')}</h2>
      <div className="card">
        <Row title={t('settings.status')} desc={hookStateText(state, isMac)}>
          <button className="btn sm" onClick={() => void window.lolapm.restartHook()}>
            {t('settings.restart')}
          </button>
        </Row>
        {isMac && (
          <Row title={t('settings.macPerms')} desc={t('settings.macPermsDesc')}>
            <div className="row">
              <button className="btn sm" onClick={() => void window.lolapm.openPermissionSettings('input')}>
                {t('btn.inputMonitoring')}
              </button>
              <button className="btn sm" onClick={() => void window.lolapm.openPermissionSettings('accessibility')}>
                {t('btn.accessibility')}
              </button>
            </div>
          </Row>
        )}
      </div>

      <h2>{t('settings.about')}</h2>
      <div className="card">
        <Row title={`Juke APM ${info?.version ?? ''} · ${t('brand.beta')}`} desc={t('settings.aboutDesc', { electron: info?.electron ?? '', platform: info?.platform ?? '' })}>
          <div className="row">
            <button className="btn sm" onClick={() => void window.lolapm.openMatchesFolder()}>
              {t('settings.dataFolder')}
            </button>
            <button className="btn sm" onClick={() => void window.lolapm.openLog()}>
              {t('settings.logFile')}
            </button>
          </div>
        </Row>
        <Row title={t('settings.updates')} desc={updateStatusText(update)}>
          <div className="row">
            {update?.state === 'available' && (
              <button className="btn sm primary" onClick={() => void window.lolapm.downloadUpdate()}>
                {t('update.download')}
              </button>
            )}
            <button className="btn sm" disabled={update?.state === 'checking'} onClick={() => void window.lolapm.checkForUpdates()}>
              {t('settings.checkUpdates')}
            </button>
          </div>
        </Row>
        <div className="mono" style={{ paddingTop: 10 }}>
          {info?.userData}
        </div>
      </div>
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="setting">
      <div>
        <div>{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      {children}
    </div>
  );
}
