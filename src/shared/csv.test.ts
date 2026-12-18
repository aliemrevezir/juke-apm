import { describe, expect, it } from 'vitest';
import { matchTimelineCsv, matchesCsv, rows } from './csv';

describe('csv', () => {
  it('virgül ve tırnak kaçışı', () => {
    expect(rows([['a,b', 'c"d', 1, null]])).toBe('"a,b","c""d",1,\n');
  });
  it('formül enjeksiyonu nötrlenir, negatif sayılar bozulmaz', () => {
    expect(rows([['=cmd()', '+1', '@x', -5]])).toBe(`"'=cmd()","'+1","'@x",-5\n`);
  });
  it('timeline başlık + satır', () => {
    const csv = matchTimelineCsv({ perSecondActions: [2, 0], perSecondClicks: [1, 0] } as never);
    expect(csv.split('\n')[0]).toBe('second,actions,clicks,rolling_apm60');
    expect(csv.split('\n')[1]).toBe('0,2,1,120');
  });
  it('matches csv', () => {
    const csv = matchesCsv([]);
    expect(csv.trim().split(',').length).toBe(14);
  });
});
