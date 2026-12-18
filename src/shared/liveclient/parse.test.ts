import { describe, expect, it } from 'vitest';
import { gameModeLabel, hasGameEnded, hasGameStarted, parseAllGameData } from './parse';

const sample = {
  activePlayer: { riotId: 'Ali#TR1', riotIdGameName: 'Ali', riotIdTagLine: 'TR1', summonerName: 'Ali', level: 7 },
  allPlayers: [
    { championName: 'Ahri', riotId: 'Ali#TR1', summonerName: 'Ali', team: 'ORDER', level: 7, scores: { kills: 3, deaths: 1, assists: 2, creepScore: 80 } },
    { championName: 'Zed', riotId: 'Enemy#EUW', summonerName: 'Enemy', team: 'CHAOS', level: 8, scores: { kills: 1, deaths: 3, assists: 0, creepScore: 70 } }
  ],
  events: { Events: [{ EventID: 0, EventName: 'GameStart', EventTime: 0.02 }, { EventID: 1, EventName: 'MinionsSpawning', EventTime: 65 }] },
  gameData: { gameMode: 'CLASSIC', gameTime: 612.3, mapName: 'Map11', mapNumber: 11 }
};

describe('parseAllGameData', () => {
  it('aktif oyuncuyu riotId ile bulur', () => {
    const g = parseAllGameData(sample)!;
    expect(g.champion).toBe('Ahri');
    expect(g.team).toBe('ORDER');
    expect(g.kills).toBe(3);
    expect(g.gameTime).toBe(612.3);
    expect(g.result).toBeNull();
    expect(g.players).toHaveLength(2);
    expect(hasGameStarted(sample, g)).toBe(true);
    expect(hasGameEnded(g)).toBe(false);
  });

  it('aktif oyuncunun kill/ölüm/asist olaylarını çıkarır (ad etiketli ya da etiketsiz)', () => {
    const withEvents = {
      ...sample,
      events: {
        Events: [
          ...sample.events.Events,
          { EventID: 2, EventName: 'ChampionKill', EventTime: 200, KillerName: 'Ali', VictimName: 'Enemy', Assisters: [] },
          { EventID: 3, EventName: 'ChampionKill', EventTime: 300, KillerName: 'Enemy#EUW', VictimName: 'Ali#TR1', Assisters: [] },
          { EventID: 4, EventName: 'ChampionKill', EventTime: 400, KillerName: 'Other', VictimName: 'Enemy', Assisters: ['Ali'] },
          { EventID: 5, EventName: 'ChampionKill', EventTime: 500, KillerName: 'Other', VictimName: 'Enemy', Assisters: [] },
          { EventID: 6, EventName: 'DragonKill', EventTime: 600, KillerName: 'Ali', Assisters: [] },
          { EventID: 7, EventName: 'TurretKilled', EventTime: 700, KillerName: 'Ali#TR1', Assisters: [] }
        ]
      }
    };
    const g = parseAllGameData(withEvents)!;
    expect(g.events.map((e) => `${e.kind}@${e.t}`)).toEqual(['start@0.02', 'kill@200', 'death@300', 'assist@400', 'objective@600', 'turret@700']);
  });

  it('GameEnd olayından sonucu okur', () => {
    const ended = { ...sample, events: { Events: [...sample.events.Events, { EventID: 9, EventName: 'GameEnd', EventTime: 1500, Result: 'Win' }] } };
    const g = parseAllGameData(ended)!;
    expect(g.result).toBe('Win');
    expect(hasGameEnded(g)).toBe(true);
  });

  it('yükleme ekranı: gameTime 0 ve GameStart yok → başlamamış', () => {
    const loading = { ...sample, events: { Events: [] }, gameData: { ...sample.gameData, gameTime: 0 } };
    const g = parseAllGameData(loading);
    expect(hasGameStarted(loading, g)).toBe(false);
  });

  it('eksik veri çökmez', () => {
    expect(parseAllGameData(null)).toBeNull();
    expect(parseAllGameData({})).toBeNull();
    const g = parseAllGameData({ gameData: {} })!;
    expect(g.champion).toBe('');
    expect(g.gameMode).toBe('UNKNOWN');
  });

  it('mod etiketleri', () => {
    expect(gameModeLabel('ARAM')).toBe('ARAM');
    expect(gameModeLabel('CLASSIC')).toBe('Ranked/Normal');
    expect(gameModeLabel(null)).toBe('-');
  });
});
