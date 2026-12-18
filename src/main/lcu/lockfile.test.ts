import { describe, expect, it } from 'vitest';
import { lockfileCandidates, parseLockfile, readLockfile } from './lockfile';

describe('lockfile', () => {
  it('geçerli lockfile satırını ayrıştırır', () => {
    expect(parseLockfile('LeagueClient:4242:51234:abcDEF123:https\n')).toEqual({ pid: 4242, port: 51234, password: 'abcDEF123', protocol: 'https' });
  });

  it('eksik alan, geçersiz port ya da protokolde null', () => {
    expect(parseLockfile('')).toBeNull();
    expect(parseLockfile('LeagueClient:1:2')).toBeNull();
    expect(parseLockfile('LeagueClient:1:99999:pw:https')).toBeNull();
    expect(parseLockfile('LeagueClient:1:5000::https')).toBeNull();
    expect(parseLockfile('LeagueClient:1:5000:pw:ftp')).toBeNull();
  });

  it('adaylar: ortam değişkeni önde, macOS kurulum yolu var', () => {
    const c = lockfileCandidates('darwin', { HOME: '/Users/x', LOL_APM_LOCKFILE: '/tmp/lf' });
    expect(c[0]).toBe('/tmp/lf');
    expect(c).toContain('/Applications/League of Legends.app/Contents/LoL/lockfile');
    expect(lockfileCandidates('win32', {})[0]).toBe('C:\\Riot Games\\League of Legends\\lockfile');
  });

  it('readLockfile ilk okunabilen geçerli dosyayı seçer, hiçbiri yoksa null', () => {
    const files: Record<string, string> = { '/b': 'bozuk', '/c': 'LeagueClient:1:5000:pw:https' };
    const read = (p: string) => {
      if (!(p in files)) throw new Error('ENOENT');
      return files[p];
    };
    expect(readLockfile(['/a', '/b', '/c'], read)?.port).toBe(5000);
    expect(readLockfile(['/a', '/b'], read)).toBeNull();
  });
});
