import { describe, expect, it } from 'vitest';
import real from './__fixtures__/allgamedata-real.json';
import { hasGameEnded, hasGameStarted, parseAllGameData } from './parse';

describe('gerçek Live Client verisi (anonimleştirilmiş)', () => {
  it('aktif oyuncu, şampiyon, takım ve skorlar okunur', () => {
    const g = parseAllGameData(real)!;
    expect(g).not.toBeNull();
    expect(g.gameMode).toBe('CLASSIC');
    expect(g.gameTime).toBeGreaterThan(0);
    expect(g.champion).toBe('Jhin');
    expect(g.team).toBe('CHAOS');
    expect(g.players).toHaveLength(10);
    expect(g.riotId).toMatch(/^Oyuncu\d+#TR$/);
    expect(hasGameStarted(real, g)).toBe(true);
    expect(hasGameEnded(g)).toBe(false);
  });
});
