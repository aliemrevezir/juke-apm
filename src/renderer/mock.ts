/**
 * Tarayıcıda (uygulama dışında) arayüzü denemek için sahte API.
 * Tauri içinde değilsek bridge/index.ts (installBridge) bunu yükler. Üretim paketine girmez (yalnızca tarayıcı modunda import edilir).
 */
import type { AppState, MatchRecord, MatchSummary, Settings } from '@shared/types';
import { DEFAULT_SETTINGS } from '@shared/types';
import { MetricsEngine, toMatchRecord } from '@shared/metrics/engine';
import { toSummary } from '@shared/metrics/summarize';
import codes from '@shared/keycodes.json';
import type { LolApmApi } from '@shared/bridge';
import { DICTS, isLang, t } from '@shared/i18n';
import type { UpdateStatus } from '@shared/update';

const K = codes as Record<string, number>;

/**
 * ?shots: tanıtım sitesinin ekran görüntüleri için sabit (tohumlu) veri. Oyunun kurallarına uygun olsun diye
 * şampiyon adları yerine rol adları gösterilir, sütun başlığı da "Role" olur; "sahte veri" bildirimi çıkmaz.
 * ?state=idle|permission|paused|manual|empty: Canlı ekranının ve boş listelerin öteki halleri.
 * ?lang=tr: tarayıcı modunda dili seç (varsayılan İngilizce).
 */
const params = new URLSearchParams(location.search);
const SHOTS = params.has('shots');
if (SHOTS) {
  let seed = 7;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const relabel: Record<'en' | 'tr', Partial<Record<keyof typeof DICTS.en, string>>> = {
    en: { 'stats.col.champion': 'Role', 'stats.byChampion': 'By role' },
    tr: { 'stats.col.champion': 'Rol', 'stats.byChampion': 'Role göre' }
  };
  for (const lang of ['en', 'tr'] as const) Object.assign(DICTS[lang], relabel[lang]);
}
const NAMES = SHOTS ? ['Mid', 'Jungle', 'Mid', 'Bot', 'Top', 'Mid'] : ['Ahri', 'Lee Sin', 'Ahri', 'Jinx', 'Yasuo', 'Ahri'];

function fakeMatch(daysAgo: number, champion: string, result: 'Win' | 'Lose', minutes: number, intensity: number): MatchRecord {
  const e = new MetricsEngine();
  const start = Date.now() - daysAgo * 86_400_000 - minutes * 60_000;
  e.startSession(start, 'auto');
  let t = start;
  const keys = [K.Q, K.W, K.E, K.R, K.D, K.F, K['1'], K['2'], K['3'], K.Space, K.Tab, K.A];
  const weights = [30, 25, 24, 8, 6, 5, 4, 3, 3, 6, 4, 10];
  const totalW = weights.reduce((a, b) => a + b, 0);
  const end = start + minutes * 60_000;
  while (t < end) {
    const phase = 0.6 + 0.6 * Math.sin((t - start) / 90_000) + 0.4 * Math.random();
    t += Math.max(60, (900 / intensity) * (1 / phase));
    if (Math.random() < 0.55) {
      e.mouseDown(Math.random() < 0.8 ? 2 : 1, t);
    } else {
      let r = Math.random() * totalW;
      let idx = 0;
      while (r > weights[idx]) r -= weights[idx++];
      e.keyDown(keys[idx], t);
      e.keyUp(keys[idx]);
    }
    if (Math.random() < 0.002) e.tick(t);
  }
  const res = e.stopSession(end);
  return toMatchRecord(res, 'auto', {
    gameMode: SHOTS || Math.random() < 0.7 ? 'CLASSIC' : 'ARAM',
    mapName: 'Map11',
    gameTime: minutes * 60,
    riotId: 'Sen#TR1',
    champion,
    team: 'ORDER',
    level: 16,
    kills: Math.floor(Math.random() * 12),
    deaths: Math.floor(Math.random() * 8),
    assists: Math.floor(Math.random() * 15),
    creepScore: 150 + Math.floor(Math.random() * 120),
    result,
    players: [],
    events: Array.from({ length: 8 }, (_, i) => ({ t: 120 + i * (minutes * 60 - 240) / 8, kind: (['kill', 'death', 'assist', 'kill', 'objective', 'death', 'kill', 'assist'] as const)[i] }))
  }, '0.1.0-mock', 0);
}

const STATE = params.get('state');
const matches: MatchRecord[] = STATE === 'empty' ? [] : [
  fakeMatch(0, NAMES[0], 'Win', 31, 1.3),
  fakeMatch(1, NAMES[1], 'Lose', 27, 1.6),
  fakeMatch(1, NAMES[2], 'Win', 38, 1.2),
  fakeMatch(2, NAMES[3], 'Win', 24, 1.1),
  fakeMatch(4, NAMES[4], 'Lose', 35, 1.8),
  fakeMatch(5, NAMES[5], 'Lose', 29, 1.25)
];

/**
 * ?many: İstatistik içgörülerini denemek için geçmişe dağılmış ~160 hafif maç özeti (yalnızca listede görünür,
 * açılınca tam kayıt yoktur). Akşam saatlerinde daha iyi, gece yarısından sonra ve oturumun 3. maçından sonra daha kötü.
 */
function manySummaries(): MatchSummary[] {
  const out: MatchSummary[] = [];
  let day = 120;
  let n = 0;
  while (out.length < 160 && day > 0) {
    day -= 1 + Math.floor(Math.random() * 2);
    const startHour = [14, 18, 19, 20, 21, 22, 23][Math.floor(Math.random() * 7)];
    const count = 1 + Math.floor(Math.random() * 5);
    let t = new Date(Date.now() - day * 86_400_000).setHours(startHour, Math.floor(Math.random() * 30), 0, 0);
    for (let i = 0; i < count; i++) {
      const hour = new Date(t).getHours();
      const durationSec = (22 + Math.floor(Math.random() * 14)) * 60;
      const apmAvg = Math.round(150 + (Math.random() - 0.5) * 80 - (hour < 6 ? 20 : 0) - i * 6);
      let p = 0.5 + (hour >= 18 && hour <= 21 ? 0.12 : 0) - (hour < 6 ? 0.15 : 0) - (i >= 2 ? 0.12 : 0) + (apmAvg - 150) / 300;
      p = Math.min(0.9, Math.max(0.1, p));
      const champion = Math.random() < 0.35 ? NAMES[0] : NAMES[1 + Math.floor(Math.random() * 4)];
      out.push({
        id: `many-${n++}`,
        startedAt: new Date(t).toISOString(),
        durationSec,
        source: 'auto',
        champion,
        gameMode: 'CLASSIC',
        result: Math.random() < p ? 'Win' : 'Lose',
        kda: `${Math.floor(Math.random() * 12)}/${Math.floor(Math.random() * 8)}/${Math.floor(Math.random() * 14)}`,
        apmAvg,
        apmPeak60: apmAvg + 60,
        eapmAvg: Math.round(apmAvg * 0.85),
        cpsAvg: Math.round(apmAvg / 40) / 10 + 1,
        cpsPeak1: 7,
        totalActions: Math.round((apmAvg * durationSec) / 60)
      });
      t += durationSec * 1000 + (3 + Math.random() * 10) * 60_000;
    }
  }
  return out;
}
const extra: MatchSummary[] = params.has('many') ? manySummaries() : [];

let settings: Settings = { ...DEFAULT_SETTINGS, language: isLang(params.get('lang')) ? (params.get('lang') as Settings['language']) : DEFAULT_SETTINGS.language };
const live = new MetricsEngine();
const LIVE_START = Date.now() - 400_000;
if (STATE !== 'idle' && STATE !== 'permission' && STATE !== 'empty') live.startSession(LIVE_START, STATE === 'manual' ? 'manual' : 'auto');
const listeners: Record<string, Array<(p: unknown) => void>> = {};
const on = (ch: string) => (cb: (p: never) => void) => {
  (listeners[ch] ??= []).push(cb as (p: unknown) => void);
  return () => {
    listeners[ch] = (listeners[ch] ?? []).filter((x) => x !== cb);
  };
};
const emit = (ch: string, p?: unknown) => (listeners[ch] ?? []).forEach((cb) => cb(p));
const mockUpdate: UpdateStatus = new URLSearchParams(location.search).has('update')
  ? {
      state: 'available',
      current: '0.1.0-mock',
      checkedAt: Date.now(),
      latest: { version: '0.2.0', pageUrl: '#', downloadUrl: '#', notes: 'New: update check and a steadier listener on macOS.', publishedAt: null }
    }
  : { state: 'up-to-date', current: '0.1.0-mock', checkedAt: Date.now() };

// Sahte aksiyonlar: dalgalı yoğunluk. ?shots: gerçek maça yakın hız (~90 APM, geçmiş ortalamanın biraz üstü)
const RATE = SHOTS ? 0.19 : 1;
const pulse = (now: number): void => {
  const burst = 0.5 + (SHOTS ? 0.25 : 0.5) * Math.sin(now / 15_000);
  if (Math.random() < (0.35 + burst * 0.5) * RATE) live.mouseDown(Math.random() < 0.8 ? 2 : 1, now);
  if (Math.random() < (0.25 + burst * 0.4) * RATE) {
    const k = [K.Q, K.W, K.E, K.R, K.D, K.F, K['1']][Math.floor(Math.random() * 7)];
    live.keyDown(k, now);
    live.keyUp(k);
  }
};
// ?shots: oturumun geçen 400 saniyesini baştan doldur (overlay ve ortalamalar ilk saniyeden dolu olsun)
if (SHOTS) {
  for (let t = LIVE_START; t < Date.now(); t += 120) {
    pulse(t);
    if ((t - LIVE_START) % 960 < 120) live.tick(t);
  }
}
if (!STATE || STATE === 'manual') setInterval(() => pulse(Date.now()), 120);
const IN_GAME = !STATE || STATE === 'paused';

const state = (): AppState => ({
  live: live.tick(Date.now()),
  hook: STATE === 'permission' ? { state: 'no-permission', code: 'need-accessibility' } : STATE === 'idle' ? { state: 'stopped' } : { state: 'running', eventsSeen: true },
  focus: STATE === 'paused' ? { known: true, isLoL: false, app: 'Discord' } : { known: true, isLoL: true, app: 'League of Legends' },
  focusPaused: STATE === 'paused',
  liveClient: {
    inGame: IN_GAME,
    lastError: null,
    game: !IN_GAME ? null : { gameMode: 'CLASSIC', mapName: 'Map11', gameTime: 400 + (Date.now() % 100000) / 1000, riotId: 'Sen#TR1', champion: NAMES[0], team: 'ORDER', level: 9, kills: 3, deaths: 1, assists: 4, creepScore: 92, result: null, players: [], events: [] }
  },
  settings
});
setInterval(() => emit('state:update', state()), 250);

const api: LolApmApi = {
  getState: async () => state(),
  onState: on('state:update'),
  onSessionChanged: on('session:changed'),
  onMatchesChanged: on('matches:changed'),
  onSettingsChanged: on('settings:changed'),
  onHookStatus: on('hook:status'),
  onLiveClientStatus: on('liveclient:status'),
  onToast: on('toast'),
  listMatches: async (): Promise<MatchSummary[]> => [...matches.map(toSummary), ...extra].sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  getMatch: async (id) => matches.find((m) => m.id === id) ?? null,
  deleteMatch: async (id) => {
    const i = matches.findIndex((m) => m.id === id);
    if (i >= 0) matches.splice(i, 1);
    emit('matches:changed');
    return i >= 0;
  },
  openMatchesFolder: async () => '',
  keyTotals: async () => {
    const keyCounts: Record<string, number> = {};
    const clicks = { left: 0, right: 0, middle: 0, other: 0 };
    for (const m of matches) {
      for (const [k, v] of Object.entries(m.keyCounts)) keyCounts[k] = (keyCounts[k] ?? 0) + v;
      clicks.left += m.clicks.left;
      clicks.right += m.clicks.right;
      clicks.middle += m.clicks.middle;
    }
    return { keyCounts, clicks, games: matches.length };
  },
  exportMatchCsv: async () => true,
  exportAllCsv: async () => true,
  // Tarayıcı modu: kaydetme penceresi yok; PNG'yi indirir ve önizleme olarak gösterir
  saveShareCard: async (id, pngDataUrl) => {
    const rec = matches.find((m) => m.id === id);
    if (!rec) return false;
    (window as unknown as { __lastShareCard?: string }).__lastShareCard = pngDataUrl;
    const old = document.getElementById('mock-share-preview');
    old?.remove();
    const wrap = document.createElement('div');
    wrap.id = 'mock-share-preview';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.75);display:flex;align-items:center;justify-content:center;z-index:9999;cursor:pointer';
    const img = document.createElement('img');
    img.src = pngDataUrl;
    img.style.cssText = 'max-height:94vh;max-width:94vw;border-radius:12px';
    wrap.appendChild(img);
    wrap.onclick = () => wrap.remove();
    document.body.appendChild(wrap);
    emit('toast', { kind: 'ok', text: t('mock.cardPreview') });
    return true;
  },
  startManual: async () => false,
  stopManual: async () => false,
  getSettings: async () => settings,
  updateSettings: async (patch) => {
    settings = { ...settings, ...patch };
    emit('settings:changed', settings);
    return settings;
  },
  restartHook: async () => ({ state: 'running', eventsSeen: true }),
  openPermissionSettings: async () => undefined,
  appInfo: async () => ({ version: '0.1.0-mock', logPath: '/mock/juke-apm.log', userData: '/mock/userData', runtime: 'mock', platform: navigator.platform, overlayHotkey: { label: '⌃⇧O', registered: true } }),
  openLog: async () => undefined,
  // ?update: güncelleme bandını göstermek için sahte yeni sürüm
  getUpdateStatus: async () => mockUpdate,
  checkForUpdates: async () => {
    emit('update:status', { state: 'checking', current: mockUpdate.current });
    await new Promise((r) => setTimeout(r, 600));
    emit('update:status', mockUpdate);
    return mockUpdate;
  },
  downloadUpdate: async () => true,
  openUpdateNotes: async () => undefined,
  onUpdateStatus: on('update:status')
};

window.lolapm = api;

// ?sharecard: ilk maçın paylaşım kartını tam boyutta göster (ekran görüntüsü için)
if (new URLSearchParams(location.search).has('sharecard')) {
  void Promise.all([import('@shared/shareCard'), import('./shareCardCanvas')]).then(([{ buildShareCard }, { renderShareCardPng }]) => {
    const latest = [...matches].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    const img = document.createElement('img');
    img.src = renderShareCardPng(buildShareCard(latest));
    img.style.cssText = 'position:fixed;left:0;top:0;width:1080px;height:1350px;z-index:99999';
    document.body.appendChild(img);
  });
}
if (!SHOTS) setTimeout(() => emit('toast', { kind: 'ok', text: t('mock.sample') }), 800);
