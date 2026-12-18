import { describe, expect, it, vi } from 'vitest';

vi.mock('./log', () => ({ log: vi.fn() }));

import { UpdateChecker } from './update';

const base = 'https://github.com/aliemrevezir/juke-apm/releases';
const rel = (tag: string) => ({
  tag_name: tag,
  html_url: `${base}/tag/${tag}`,
  draft: false,
  prerelease: false,
  body: 'Notes',
  assets: [{ name: 'Juke-APM-mac-arm64.dmg', browser_download_url: `${base}/download/${tag}/Juke-APM-mac-arm64.dmg` }]
});
const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });

function make(fetchImpl: ConstructorParameters<typeof UpdateChecker>[0]['fetchImpl'], current = '0.1.1') {
  return new UpdateChecker({ currentVersion: current, platform: 'darwin', arch: 'arm64', fetchImpl, now: () => 1000 });
}

describe('UpdateChecker', () => {
  it('yeni sürüm varsa available bildirir', async () => {
    const c = make(ok(rel('v0.2.0')));
    const seen: string[] = [];
    c.on('status', (s) => seen.push(s.state));
    const s = await c.check();
    expect(s.state).toBe('available');
    if (s.state === 'available') expect(s.latest.downloadUrl).toBe(`${base}/download/v0.2.0/Juke-APM-mac-arm64.dmg`);
    expect(seen).toEqual(['checking', 'available']);
  });

  it('aynı ya da eski sürümde up-to-date der', async () => {
    expect((await make(ok(rel('v0.1.1'))).check()).state).toBe('up-to-date');
    expect((await make(ok(rel('v0.1.0'))).check()).state).toBe('up-to-date');
  });

  it('HTTP hatası ve bozuk yanıt error olur', async () => {
    const s = await make(async () => ({ ok: false, status: 403, json: async () => ({}) })).check();
    expect(s).toMatchObject({ state: 'error', error: 'HTTP 403' });
    expect((await make(ok({ message: 'x' })).check()).state).toBe('error');
    expect((await make(async () => Promise.reject(new Error('offline'))).check())).toMatchObject({ state: 'error', error: 'offline' });
  });

  it('bilinen yeni sürüm sonraki ağ hatasında kaybolmaz', async () => {
    let fail = false;
    const c = make(async () => {
      if (fail) throw new Error('offline');
      return { ok: true, status: 200, json: async () => rel('v0.2.0') };
    });
    await c.check();
    fail = true;
    expect((await c.check()).state).toBe('available');
  });

  it('eşzamanlı çağrılar tek istek yapar', async () => {
    const f = vi.fn(ok(rel('v0.2.0')));
    const c = make(f);
    await Promise.all([c.check(), c.check(), c.check()]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('istek zaman aşımına uğrar', async () => {
    const c = new UpdateChecker({
      currentVersion: '0.1.1',
      platform: 'darwin',
      arch: 'arm64',
      timeoutMs: 20,
      fetchImpl: (_url, init) =>
        new Promise((_res, rej) => {
          init.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        })
    });
    expect(await c.check()).toMatchObject({ state: 'error', error: 'zaman aşımı' });
  });
});
