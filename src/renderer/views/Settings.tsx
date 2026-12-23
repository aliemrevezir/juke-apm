import React, { useEffect, useState } from 'react';
import { updateStatusText, useUpdateStatus } from '../components/Update';
import type { AppState, HookStatus, Settings } from '@shared/types';
import { LANGS, isLang, t } from '@shared/i18n';
import { Page, Section, Switch } from '../components/ui';
import type { AppInfo } from '@shared/bridge';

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
        <div className="buttons">
          <button className="btn" onClick={() => void window.lolapm.openPermissionSettings('input')}>
            {t('btn.inputMonitoringSetting')}
          </button>
          <button className="btn" onClick={() => void window.lolapm.restartHook()}>
            {t('btn.restartListener')}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className={`banner ${hook.state === 'error' ? 'bad' : 'warn'}`}>
      <p>
        <b>{hook.state === 'error' ? t('hook.errorTitle') : t('hook.permissionTitle')}</b>
        {hookMessage(hook)}
      </p>
      <div className="buttons">
        <button className="btn" onClick={() => void window.lolapm.openPermissionSettings('input')}>
          {t('btn.inputMonitoringSetting')}
        </button>
        <button className="btn" onClick={() => void window.lolapm.openPermissionSettings('accessibility')}>
          {t('btn.accessibilitySetting')}
        </button>
        <button className="btn primary" onClick={() => void window.lolapm.restartHook()}>
          {t('btn.restartListener')}
        </button>
      </div>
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
  if (!s) return <Page title={t('nav.settings')}>{null}</Page>;
  const set = (patch: Partial<Settings>) => void window.lolapm.updateSettings(patch).then(setS);
  const toggle = (key: 'autoRecord' | 'listenAlways' | 'countModifiers' | 'keepRunningInTray' | 'focusFilter' | 'overlay' | 'analytics' | 'launchAtLogin', title: string, desc: string) => (
    <Row title={title} desc={desc}>
      <Switch label={title} on={s[key]} onChange={(v) => set({ [key]: v })} />
    </Row>
  );

  return (
    <Page title={t('nav.settings')}>
      {state && <PermissionBanner hook={state.hook} />}

      <Section title={t('settings.general')}>
        <div className="group">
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
          {toggle('launchAtLogin', t('settings.launchAtLogin'), isMac ? t('settings.launchAtLoginMac') : t('settings.launchAtLoginOther'))}
          {toggle('keepRunningInTray', t('settings.tray'), t('settings.trayDesc'))}
        </div>
      </Section>

      <Section title={t('settings.matches')}>
        <div className="group">
          {toggle('overlay', t('settings.overlay'), t('settings.overlayDesc', { hotkey: overlayHotkeyNote(info) }))}
          {toggle('autoRecord', t('settings.autoRecord'), t('settings.autoRecordDesc'))}
          <Row title={t('settings.minSession')} desc={t('settings.minSessionDesc')}>
            <input type="number" aria-label={t('settings.minSession')} min={0} step={10} value={s.minSessionSec} onChange={(e) => set({ minSessionSec: Math.max(0, Number(e.target.value) || 0) })} />
          </Row>
        </div>
      </Section>

      <Section title={t('settings.counting')}>
        <div className="group">
          {toggle('focusFilter', t('settings.focusFilter'), t('settings.focusFilterDesc'))}
          {toggle('listenAlways', t('settings.listenAlways'), t('settings.listenAlwaysDesc'))}
          {toggle('countModifiers', t('settings.countModifiers'), t('settings.countModifiersDesc'))}
          <Row title={t('settings.listener')} desc={hookStateText(state, isMac)}>
            <button className="btn" onClick={() => void window.lolapm.restartHook()}>
              {t('settings.restart')}
            </button>
          </Row>
          {isMac && (
            <Row title={t('settings.macPerms')} desc={t('settings.macPermsDesc')}>
              <div className="buttons">
                <button className="btn" onClick={() => void window.lolapm.openPermissionSettings('input')}>
                  {t('btn.inputMonitoring')}
                </button>
                <button className="btn" onClick={() => void window.lolapm.openPermissionSettings('accessibility')}>
                  {t('btn.accessibility')}
                </button>
              </div>
            </Row>
          )}
        </div>
      </Section>

      <Section title={t('settings.privacy')} note={t('settings.sub')}>
        <div className="group">{toggle('analytics', t('settings.analytics'), t('settings.analyticsDesc'))}</div>
      </Section>

      <Section title={t('settings.about')}>
        <div className="group">
          <Row title={`Juke APM ${info?.version ?? ''} ${t('brand.beta')}`} desc={updateStatusText(update)}>
            <div className="buttons">
              <button className="btn" disabled={update?.state === 'checking'} onClick={() => void window.lolapm.checkForUpdates()}>
                {t('settings.checkUpdates')}
              </button>
              {update?.state === 'available' && (
                <button className="btn primary" onClick={() => void window.lolapm.downloadUpdate()}>
                  {t('update.download')}
                </button>
              )}
            </div>
          </Row>
          <Row title={t('settings.data')} desc={info?.userData}>
            <div className="buttons">
              <button className="btn" onClick={() => void window.lolapm.openMatchesFolder()}>
                {t('settings.dataFolder')}
              </button>
              <button className="btn" onClick={() => void window.lolapm.openLog()}>
                {t('settings.logFile')}
              </button>
            </div>
          </Row>
        </div>
        <p className="note legal">{t('settings.aboutDesc', { runtime: info?.runtime ?? '', platform: info?.platform ?? '' })}</p>
      </Section>
    </Page>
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
