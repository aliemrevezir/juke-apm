import { t } from '../i18n';
import type { GameEvent, GameInfo, PlayerInfo } from '../types';

/** Riot Live Client Data API (https://127.0.0.1:2999/liveclientdata/allgamedata) ham şekli (kullanılan alanlar) */
export interface AllGameData {
  activePlayer?: {
    riotId?: string;
    riotIdGameName?: string;
    riotIdTagLine?: string;
    summonerName?: string;
    level?: number;
  };
  allPlayers?: Array<{
    championName?: string;
    rawChampionName?: string;
    riotId?: string;
    riotIdGameName?: string;
    summonerName?: string;
    team?: string;
    level?: number;
    scores?: { kills?: number; deaths?: number; assists?: number; creepScore?: number };
  }>;
  events?: {
    Events?: Array<{
      EventID?: number;
      EventName?: string;
      EventTime?: number;
      Result?: string;
      KillerName?: string;
      VictimName?: string;
      Assisters?: string[];
    }>;
  };
  gameData?: { gameMode?: string; gameTime?: number; mapName?: string; mapNumber?: number };
}

/** Ham veriyi uygulamanın GameInfo tipine çevirir. Geçersiz/boş veri → null. */
export function parseAllGameData(raw: unknown): GameInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as AllGameData;
  if (!d.gameData) return null;
  const players: PlayerInfo[] = (d.allPlayers ?? []).map((p) => ({
    name: p.riotId ?? p.riotIdGameName ?? p.summonerName ?? '?',
    champion: p.championName ?? (p.rawChampionName ?? '').replace(/^game_character_displayname_/, '') ?? '?',
    team: p.team ?? '?'
  }));
  const ap = d.activePlayer ?? {};
  const myId = ap.riotId ?? ap.summonerName ?? ap.riotIdGameName ?? '';
  const me =
    (d.allPlayers ?? []).find((p) => p.riotId && p.riotId === ap.riotId) ??
    (d.allPlayers ?? []).find((p) => p.summonerName && p.summonerName === ap.summonerName) ??
    (d.allPlayers ?? []).find((p) => p.riotIdGameName && p.riotIdGameName === ap.riotIdGameName);
  const end = (d.events?.Events ?? []).find((e) => e.EventName === 'GameEnd');
  const result = end?.Result === 'Win' ? 'Win' : end?.Result === 'Lose' ? 'Lose' : null;
  // Olay adları riotId ("Ad#TAG"), riotIdGameName ("Ad") ya da summonerName olabilir: hepsini eşle
  const myNames = new Set([ap.riotId, ap.riotIdGameName, ap.summonerName, me?.riotId, me?.riotIdGameName, me?.summonerName].filter((x): x is string => !!x));
  const events: GameEvent[] = [];
  for (const e of d.events?.Events ?? []) {
    const t = typeof e.EventTime === 'number' ? e.EventTime : 0;
    switch (e.EventName) {
      case 'GameStart':
        events.push({ t, kind: 'start' });
        break;
      case 'GameEnd':
        events.push({ t, kind: 'end' });
        break;
      case 'ChampionKill':
        if (e.KillerName && myNames.has(e.KillerName)) events.push({ t, kind: 'kill' });
        else if (e.VictimName && myNames.has(e.VictimName)) events.push({ t, kind: 'death' });
        else if ((e.Assisters ?? []).some((a) => myNames.has(a))) events.push({ t, kind: 'assist' });
        break;
      case 'TurretKilled':
      case 'InhibKilled':
        if (e.KillerName && myNames.has(e.KillerName)) events.push({ t, kind: 'turret' });
        break;
      case 'DragonKill':
      case 'BaronKill':
      case 'HeraldKill':
      case 'HordeKill':
      case 'AtakhanKill':
        if ((e.KillerName && myNames.has(e.KillerName)) || (e.Assisters ?? []).some((a) => myNames.has(a))) events.push({ t, kind: 'objective' });
        break;
      default:
        break;
    }
  }
  return {
    gameMode: d.gameData.gameMode ?? 'UNKNOWN',
    mapName: d.gameData.mapName ?? '',
    gameTime: typeof d.gameData.gameTime === 'number' ? d.gameData.gameTime : 0,
    riotId: myId,
    champion: me?.championName ?? '',
    team: me?.team ?? '',
    level: me?.level ?? ap.level ?? 0,
    kills: me?.scores?.kills ?? 0,
    deaths: me?.scores?.deaths ?? 0,
    assists: me?.scores?.assists ?? 0,
    creepScore: me?.scores?.creepScore ?? 0,
    result,
    players,
    events
  };
}

/** Oyun gerçekten başladı mı (yükleme ekranında gameTime 0 ve GameStart olayı yok) */
export function hasGameStarted(raw: unknown, info: GameInfo | null): boolean {
  if (!info) return false;
  if (info.gameTime > 0) return true;
  const d = raw as AllGameData;
  return (d.events?.Events ?? []).some((e) => e.EventName === 'GameStart');
}

export function hasGameEnded(info: GameInfo | null): boolean {
  return !!info && info.result !== null;
}

/** Oyun modu kodunu seçili dilde okunabilir etikete çevir */
export function gameModeLabel(mode: string | null | undefined): string {
  switch ((mode ?? '').toUpperCase()) {
    case 'CLASSIC':
      return t('mode.classic');
    case 'ARAM':
      return 'ARAM';
    case 'URF':
      return 'URF';
    case 'PRACTICETOOL':
      return t('mode.practice');
    case 'TUTORIAL':
      return t('mode.tutorial');
    case 'CHERRY':
      return 'Arena';
    case 'NEXUSBLITZ':
      return 'Nexus Blitz';
    case 'SWIFTPLAY':
      return t('mode.swiftplay');
    case '':
      return '-';
    default:
      return mode ?? '-';
  }
}
