import { describe, expect, it, vi } from 'vitest';

vi.mock('../log', () => ({ log: () => undefined }));

import { FocusWatcher, parseLsappinfo } from './focus';

describe('parseLsappinfo', () => {
  it('LoL istemcisi ve oyun istemcisi LoL sayılır', () => {
    expect(parseLsappinfo('"LSDisplayName"="League of Legends"\n"CFBundleIdentifier"="com.riotgames.LeagueofLegends.GameClient"\n')).toEqual({ app: 'League of Legends', bundleId: 'com.riotgames.LeagueofLegends.GameClient', isLoL: true });
    expect(parseLsappinfo('"LSDisplayName"="League of Legends"\n"CFBundleIdentifier"="com.riotgames.LeagueofLegends.LeagueClientUx"\n').isLoL).toBe(true);
  });
  it('diğer uygulamalar LoL değil, boş çıktı çökmez', () => {
    expect(parseLsappinfo('"LSDisplayName"="Brave Browser"\n"CFBundleIdentifier"="com.brave.Browser"\n')).toEqual({ app: 'Brave Browser', bundleId: 'com.brave.Browser', isLoL: false });
    expect(parseLsappinfo('')).toEqual({ app: '', bundleId: '', isLoL: false });
  });
});

describe('parseLsappinfo (newer macOS key names)', () => {
  it('reads bundleID with or without quotes around the key', () => {
    expect(parseLsappinfo('bundleID="com.riotgames.LeagueofLegends.GameClient"\nname="League of Legends"\n')).toEqual({
      app: 'League of Legends',
      bundleId: 'com.riotgames.LeagueofLegends.GameClient',
      isLoL: true
    });
    expect(parseLsappinfo('    "bundleID" = "com.brave.Browser"\n')).toMatchObject({ bundleId: 'com.brave.Browser', isLoL: false });
  });
});

describe('FocusWatcher (macOS)', () => {
  const settle = () => new Promise((r) => setTimeout(r, 30));
  function make(info: () => string) {
    return new FocusWatcher(2, { platform: 'darwin', run: async (_cmd, args) => (args[0] === 'front' ? 'ASN:0x0-0x1001:\n' : info()) });
  }

  it('turns the filter off when the output has no bundle id, and recovers', async () => {
    let out = 'bundleID="com.brave.Browser"\n';
    const w = make(() => out);
    w.start();
    await settle();
    expect(w.getState()).toMatchObject({ known: true, isLoL: false });
    out = 'someNewKey="com.riotgames.LeagueofLegends.GameClient"\n';
    await settle();
    expect(w.getState()).toEqual({ known: false, isLoL: true, app: '', bundleId: '' });
    out = 'bundleID="com.riotgames.LeagueofLegends.GameClient"\n';
    await settle();
    expect(w.getState()).toMatchObject({ known: true, isLoL: true });
    w.stop();
  });
});

describe('FocusWatcher.setState', () => {
  it('yalnızca değişimde change yayar', () => {
    const w = new FocusWatcher();
    const cb = vi.fn();
    w.on('change', cb);
    w.setState({ known: true, isLoL: false, app: 'A', bundleId: 'a' });
    w.setState({ known: true, isLoL: false, app: 'A', bundleId: 'a' });
    w.setState({ known: true, isLoL: true, app: 'LoL', bundleId: 'com.riotgames.LeagueofLegends.GameClient' });
    expect(cb).toHaveBeenCalledTimes(2);
  });
});

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { parseWinForeground, WIN_FOREGROUND_SCRIPT } from './focus';

describe('parseWinForeground', () => {
  it('oyun ve istemci süreçlerini tanır (büyük/küçük harf, CRLF)', () => {
    expect(parseWinForeground('League of Legends\r')).toEqual({ isLoL: true, app: 'League of Legends', bundleId: 'League of Legends' });
    expect(parseWinForeground('LeagueClientUx')?.isLoL).toBe(true);
    expect(parseWinForeground('LeagueClientUxRender')?.isLoL).toBe(true);
    expect(parseWinForeground('leagueclient')?.isLoL).toBe(true);
  });
  it('diğer süreçler oyun değil; adında League geçse de kesin eşleşme ister', () => {
    expect(parseWinForeground('Discord')?.isLoL).toBe(false);
    expect(parseWinForeground('chrome')?.isLoL).toBe(false);
    expect(parseWinForeground('League of Legends Wiki Viewer')?.isLoL).toBe(false);
  });
  it('boş satır yok sayılır', () => {
    expect(parseWinForeground('')).toBeNull();
    expect(parseWinForeground('  \r')).toBeNull();
  });
  it('betik ebeveyn ölünce kendini kapatır ve aralığı kullanır', () => {
    const s = WIN_FOREGROUND_SCRIPT(4242, 1000);
    expect(s).toContain('GetForegroundWindow');
    expect(s).toContain('4242');
    expect(s).toContain('-Milliseconds 1000');
  });
});

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  killed = false;
  kill(): boolean {
    this.killed = true;
    return true;
  }
}

describe('FocusWatcher (Windows)', () => {
  function make() {
    const children: FakeChild[] = [];
    const spawn = vi.fn(() => {
      const c = new FakeChild();
      children.push(c);
      return c as never;
    });
    const w = new FocusWatcher(1000, { platform: 'win32', spawn, restartDelayMs: 0 });
    return { w, spawn, children };
  }

  it('PowerShell satırlarından durumu günceller', async () => {
    const { w, spawn, children } = make();
    w.start();
    expect(spawn).toHaveBeenCalledTimes(1);
    children[0].stdout.write('Discord\r\n');
    await new Promise((r) => setImmediate(r));
    expect(w.getState()).toMatchObject({ known: true, isLoL: false, app: 'Discord' });
    children[0].stdout.write('League of Legends\r\n');
    await new Promise((r) => setImmediate(r));
    expect(w.getState()).toMatchObject({ known: true, isLoL: true });
    w.stop();
    expect(children[0].killed).toBe(true);
  });

  it('süreç art arda 3 kez ölürse filtreyi bırakır (known:false, isLoL:true)', async () => {
    const { w, spawn, children } = make();
    w.start();
    children[0].stdout.write('Discord\n');
    await new Promise((r) => setImmediate(r));
    for (let i = 0; i < 3; i++) {
      children[i].emit('exit', 1);
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(w.getState()).toEqual({ known: false, isLoL: true, app: '', bundleId: '' });
    expect(spawn).toHaveBeenCalledTimes(3);
    w.stop();
  });

  it('stop sonrası çıkış yeniden başlatmaz', async () => {
    const { w, spawn, children } = make();
    w.start();
    w.stop();
    children[0].emit('exit', 0);
    await new Promise((r) => setTimeout(r, 5));
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});
