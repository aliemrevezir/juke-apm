import type { Lang } from './i18n';

/** Paylaşılan tipler: arayüz ve Rust çekirdeği aynı sözlüğü kullanır. */

export type InputKind = 'key' | 'mouse';

export interface LiveStats {
  /** Kayıt (maç veya manuel oturum) sürüyor mu */
  recording: boolean;
  recordingSource: 'auto' | 'manual' | null;
  /** Oturum başından bu yana geçen saniye (kayıt yoksa 0) */
  elapsedSec: number;
  /** Son 10 saniyedeki aksiyonlardan türetilen anlık APM */
  apm10: number;
  /** Son 60 saniyedeki aksiyon sayısı (klasik APM) */
  apm60: number;
  /** Etkili APM: aynı tuşa/düğmeye 100 ms içinde tekrar basış sayılmaz (spam filtresi) */
  eapm60: number;
  eapmAvg: number;
  /** Oturum ortalaması: toplam aksiyon / geçen dakika */
  apmAvg: number;
  apmPeak60: number;
  apmPeak10: number;
  /** Son 1 saniyedeki tıklama sayısı */
  cps1: number;
  /** Son 5 saniyenin ortalaması (tıklama/sn) */
  cps5: number;
  cpsAvg: number;
  cpsPeak1: number;
  cpsPeak5: number;
  totalActions: number;
  totalKeys: number;
  totalClicks: number;
  clicks: ClickCounts;
}

export interface ClickCounts {
  left: number;
  right: number;
  middle: number;
  other: number;
}

export interface PlayerInfo {
  name: string;
  champion: string;
  team: 'ORDER' | 'CHAOS' | string;
}

export type GameEventKind = 'kill' | 'death' | 'assist' | 'turret' | 'objective' | 'start' | 'end';

export interface GameEvent {
  /** Oyun içi saniye */
  t: number;
  kind: GameEventKind;
}

export interface GameInfo {
  gameMode: string;
  mapName: string;
  /** Oyun içi süre (saniye) */
  gameTime: number;
  riotId: string;
  champion: string;
  team: string;
  level: number;
  kills: number;
  deaths: number;
  assists: number;
  creepScore: number;
  result: 'Win' | 'Lose' | null;
  players: PlayerInfo[];
  /** Aktif oyuncuyu ilgilendiren olaylar (kill, ölüm, asist, kule, hedef) */
  events: GameEvent[];
}

export interface MatchRecord {
  id: string;
  /** ISO zaman damgası */
  startedAt: string;
  endedAt: string;
  durationSec: number;
  source: 'auto' | 'manual';
  game: GameInfo | null;
  /** Oturum başladığında oyun içi süre (olayları oturum saniyesine çevirmek için) */
  gameTimeAtStart: number | null;
  totals: {
    actions: number;
    keys: number;
    clicks: number;
    /** Spam filtresinden geçen aksiyonlar (EAPM için) */
    effective: number;
  };
  clicks: ClickCounts;
  apm: { avg: number; peak60: number; peak10: number; effAvg: number; effPeak60: number };
  cps: { avg: number; peak1: number; peak5: number };
  /** Oturum başından itibaren saniyelik aksiyon sayıları */
  perSecondActions: number[];
  /** Oturum başından itibaren saniyelik tıklama sayıları */
  perSecondClicks: number[];
  /** Tuş etiketi → basış sayısı */
  keyCounts: Record<string, number>;
  /** Ekstra meta: app sürümü vb. */
  appVersion: string;
  /** Sonuç nereden geldi: Live Client GameEnd olayı ya da sonradan LCU (istemci) */
  resultSource?: ResultSource;
  /** LCU'dan eşleşen maçın kimliği (sonradan doldurulduysa) */
  lcuGameId?: number | null;
}

export type ResultSource = 'live-client' | 'lcu-eog' | 'lcu-history';

/** Listeleme için hafif özet (index.json) */
export interface MatchSummary {
  id: string;
  startedAt: string;
  durationSec: number;
  source: 'auto' | 'manual';
  champion: string | null;
  gameMode: string | null;
  result: 'Win' | 'Lose' | null;
  kda: string | null;
  apmAvg: number;
  apmPeak60: number;
  eapmAvg: number;
  cpsAvg: number;
  cpsPeak1: number;
  totalActions: number;
}

export interface Settings {
  /** Arayüz dili (varsayılan İngilizce) */
  language: Lang;
  /** Live Client API maç algıladığında otomatik kayıt başlat */
  autoRecord: boolean;
  /** Maç dışında da dinle (Canlı sekmesi önizlemesi için) */
  listenAlways: boolean;
  /** Shift/Ctrl/Alt/Cmd basışlarını aksiyon say */
  countModifiers: boolean;
  /** Bundan kısa oturumları kaydetme (saniye) */
  minSessionSec: number;
  /** Pencere kapatılınca tepside çalışmaya devam et */
  keepRunningInTray: boolean;
  /** macOS/Windows oturum açılışında başlat */
  launchAtLogin: boolean;
  /** LoL istemcisi açılınca uygulamayı tepside aç */
  openWithClient: boolean;
  /** Maç kaydında yalnızca oyun öndeyken say (alt-tab'da Discord vb. sayılmaz; macOS ve Windows) */
  focusFilter: boolean;
  /** Maç sırasında sağ üstte küçük, tıklanmaz overlay (anlık APM/EAPM/CPS, rekor uyarısı) */
  overlay: boolean;
  /** Anonim kullanım istatistikleri (uygulama açılışı, maç başı/sonu) PostHog'a gönderilsin */
  analytics: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'en',
  autoRecord: true,
  listenAlways: true,
  countModifiers: false,
  minSessionSec: 60,
  keepRunningInTray: true,
  launchAtLogin: false,
  openWithClient: false,
  focusFilter: true,
  overlay: true,
  analytics: true
};

export type HookStatus =
  | { state: 'running'; eventsSeen: boolean }
  | { state: 'stopped' }
  /** Metin renderer'da seçili dilde kurulur (code → sözlük anahtarı) */
  | { state: 'no-permission'; code: 'need-accessibility' | 'need-permissions' }
  | { state: 'error'; code?: 'load-failed'; message: string };

export interface LiveClientStatus {
  inGame: boolean;
  lastError: string | null;
  game: GameInfo | null;
}

export interface FocusInfo {
  known: boolean;
  isLoL: boolean;
  app: string;
}

export interface AppState {
  live: LiveStats;
  hook: HookStatus;
  liveClient: LiveClientStatus;
  focus: FocusInfo;
  /** Odak filtresi şu an sayımı durduruyor mu */
  focusPaused: boolean;
  settings: Settings;
}
