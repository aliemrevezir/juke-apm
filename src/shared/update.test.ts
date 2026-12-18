import { describe, expect, it } from 'vitest';
import { assetMatches, compareVersions, isTrustedReleaseUrl, parseRelease, parseVersion, RELEASES_PAGE } from './update';

const base = 'https://github.com/aliemrevezir/juke-apm/releases';
const release = {
  tag_name: 'v0.2.0',
  html_url: `${base}/tag/v0.2.0`,
  draft: false,
  prerelease: false,
  published_at: '2026-12-20T10:00:00Z',
  body: 'New: update check.\n\nMac (Apple Silicon) and Windows.',
  assets: [
    { name: 'SHA256SUMS.txt', browser_download_url: `${base}/download/v0.2.0/SHA256SUMS.txt` },
    { name: 'Juke-APM-Setup-win-x64.exe', browser_download_url: `${base}/download/v0.2.0/Juke-APM-Setup-win-x64.exe` },
    { name: 'Juke-APM-mac-arm64.dmg', browser_download_url: `${base}/download/v0.2.0/Juke-APM-mac-arm64.dmg` }
  ]
};

describe('parseVersion / compareVersions', () => {
  it('okur ve karşılaştırır', () => {
    expect(parseVersion('v1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion('0.1.1-beta.2')).toEqual([0, 1, 1]);
    expect(parseVersion('latest')).toBeNull();
    expect(compareVersions('0.2.0', '0.1.1')).toBeGreaterThan(0);
    expect(compareVersions('v0.1.10', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('0.1.1', 'v0.1.1')).toBe(0);
    expect(compareVersions('0.1.0', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('bozuk', '0.0.1')).toBeLessThan(0);
  });
});

describe('assetMatches', () => {
  it('platforma göre dosyayı seçer', () => {
    expect(assetMatches('Juke-APM-mac-arm64.dmg', 'darwin', 'arm64')).toBe(true);
    expect(assetMatches('Juke-APM-mac-arm64.dmg', 'darwin', 'x64')).toBe(false);
    expect(assetMatches('Juke-APM-Setup-win-x64.exe', 'win32', 'x64')).toBe(true);
    expect(assetMatches('Juke-APM.dmg', 'darwin', 'x64')).toBe(true);
    expect(assetMatches('SHA256SUMS.txt', 'darwin', 'arm64')).toBe(false);
    expect(assetMatches('Juke-APM-mac-arm64.dmg', 'linux', 'arm64')).toBe(false);
  });
});

describe('isTrustedReleaseUrl', () => {
  it('yalnızca sürüm reposunun GitHub adreslerine izin verir', () => {
    expect(isTrustedReleaseUrl(`${base}/tag/v0.2.0`)).toBe(true);
    expect(isTrustedReleaseUrl('http://github.com/aliemrevezir/juke-apm/releases/x')).toBe(false);
    expect(isTrustedReleaseUrl('https://github.com/someone/else/releases/x')).toBe(false);
    expect(isTrustedReleaseUrl('https://evil.example/aliemrevezir/juke-apm/releases/')).toBe(false);
    expect(isTrustedReleaseUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('parseRelease', () => {
  it('mac ve windows için doğru indirme adresini verir', () => {
    const mac = parseRelease(release, 'darwin', 'arm64');
    expect(mac).toEqual({
      version: '0.2.0',
      pageUrl: `${base}/tag/v0.2.0`,
      downloadUrl: `${base}/download/v0.2.0/Juke-APM-mac-arm64.dmg`,
      notes: 'New: update check.',
      publishedAt: '2026-12-20T10:00:00Z'
    });
    expect(parseRelease(release, 'win32', 'x64')?.downloadUrl).toBe(`${base}/download/v0.2.0/Juke-APM-Setup-win-x64.exe`);
  });

  it('uyan dosya yoksa sürüm sayfasına düşer', () => {
    expect(parseRelease(release, 'darwin', 'x64')?.downloadUrl).toBe(`${base}/tag/v0.2.0`);
  });

  it('güvenilmeyen adresleri kullanmaz', () => {
    const r = parseRelease({ ...release, html_url: 'https://evil.example/x', assets: [{ name: 'Juke-APM-mac-arm64.dmg', browser_download_url: 'https://evil.example/a.dmg' }] }, 'darwin', 'arm64');
    expect(r?.pageUrl).toBe(RELEASES_PAGE);
    expect(r?.downloadUrl).toBe(RELEASES_PAGE);
  });

  it('taslak, ön sürüm ve bozuk yanıtı reddeder', () => {
    expect(parseRelease({ ...release, draft: true }, 'darwin', 'arm64')).toBeNull();
    expect(parseRelease({ ...release, prerelease: true }, 'darwin', 'arm64')).toBeNull();
    expect(parseRelease({ message: 'API rate limit exceeded' }, 'darwin', 'arm64')).toBeNull();
    expect(parseRelease(null, 'darwin', 'arm64')).toBeNull();
  });

  it('başlığı atlayıp ilk düz paragrafı Markdown işaretsiz alır', () => {
    const body = "## What's new\n\n- **Update check.** The app tells you when a [new version](https://x) is out.\n- Second item\n\n## Download";
    expect(parseRelease({ ...release, body }, 'darwin', 'arm64')?.notes).toBe('Update check. The app tells you when a new version is out. Second item');
    expect(parseRelease({ ...release, body: '## Only headings\n\n### More' }, 'darwin', 'arm64')?.notes).toBe('');
  });

  it('uzun notları kısaltır', () => {
    const r = parseRelease({ ...release, body: 'a'.repeat(500) }, 'darwin', 'arm64');
    expect(r?.notes.length).toBe(280);
    expect(r?.notes.endsWith('…')).toBe(true);
  });
});
