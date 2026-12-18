import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./log', () => ({ log: () => undefined }));

import { Analytics, POSTHOG_HOST, POSTHOG_PROJECT_KEY, loadOrCreateDistinctId, recordAppVersion } from './analytics';

const fixedNow = () => new Date('2026-12-02T13:00:00.000Z');

describe('Analytics', () => {
  it('olayı EU capture adresine, anonim kimlik ve temel özelliklerle gönderir', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    const a = new Analytics({ distinctId: 'id-1', isEnabled: () => true, baseProps: { app_version: '0.1.0', platform: 'darwin' }, fetchImpl, now: fixedNow });
    a.capture('match_ended', { duration_sec: 1200 });
    await a.flush();
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { method: string; body: string }];
    expect(url).toBe(`${POSTHOG_HOST}/i/v0/e/`);
    expect(url.startsWith('https://eu.i.posthog.com')).toBe(true);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      api_key: POSTHOG_PROJECT_KEY,
      event: 'match_ended',
      distinct_id: 'id-1',
      timestamp: '2026-12-02T13:00:00.000Z',
      properties: { app_version: '0.1.0', platform: 'darwin', duration_sec: 1200, $lib: 'juke-apm-desktop' }
    });
  });

  it('kapalıyken hiçbir istek atmaz', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    const a = new Analytics({ distinctId: 'id-1', isEnabled: () => false, baseProps: {}, fetchImpl });
    a.capture('app_opened');
    await a.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('ağ hatası fırlatmaz', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    });
    const a = new Analytics({ distinctId: 'id-1', isEnabled: () => true, baseProps: {}, fetchImpl });
    expect(() => a.capture('app_opened')).not.toThrow();
    await expect(a.flush()).resolves.toBeUndefined();
  });
});

describe('loadOrCreateDistinctId', () => {
  it('ilk çağrıda UUID üretir, sonraki çağrılarda aynısını döner', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apm-an-'));
    const id = loadOrCreateDistinctId(dir);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(loadOrCreateDistinctId(dir)).toBe(id);
    expect(readFileSync(join(dir, 'analytics-id'), 'utf8')).toBe(id);
  });

  it('bozuk dosyayı yenisiyle değiştirir', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apm-an-'));
    writeFileSync(join(dir, 'analytics-id'), 'bozuk');
    expect(loadOrCreateDistinctId(dir)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('recordAppVersion', () => {
  it('ilk açılışta önceki yok, sonra sürüm değişimini bildirir', () => {
    const dir = mkdtempSync(join(tmpdir(), 'juke-ver-'));
    expect(recordAppVersion(dir, '0.1.1')).toEqual({ previous: null, changed: false });
    expect(recordAppVersion(dir, '0.1.1')).toEqual({ previous: '0.1.1', changed: false });
    expect(recordAppVersion(dir, '0.2.0')).toEqual({ previous: '0.1.1', changed: true });
    expect(readFileSync(join(dir, 'last-version'), 'utf8')).toBe('0.2.0');
    expect(recordAppVersion(dir, '0.2.0')).toEqual({ previous: '0.2.0', changed: false });
  });
});
