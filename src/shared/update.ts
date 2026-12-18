/**
 * Güncelleme kontrolü için saf yardımcılar: GitHub "latest release" yanıtını okur, sürümleri karşılaştırır.
 * Sürümler herkese açık aliemrevezir/juke-apm reposunun GitHub Releases bölümünde yayımlanır.
 */

export const RELEASES_REPO = 'aliemrevezir/juke-apm';
export const LATEST_RELEASE_API = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${RELEASES_REPO}/releases/latest`;

export interface ReleaseInfo {
  /** "0.2.0" (baştaki v atılmış) */
  version: string;
  /** Sürüm sayfası (notlar) */
  pageUrl: string;
  /** Bu platformun kurulum dosyası; yoksa sürüm sayfası */
  downloadUrl: string;
  /** Sürüm notlarının ilk paragrafı (kısa) */
  notes: string;
  publishedAt: string | null;
}

export type UpdateStatus =
  | { state: 'idle'; current: string }
  | { state: 'checking'; current: string }
  | { state: 'up-to-date'; current: string; checkedAt: number }
  | { state: 'available'; current: string; checkedAt: number; latest: ReleaseInfo }
  | { state: 'error'; current: string; checkedAt: number; error: string };

/** "v1.2.3", "1.2.3-beta.1" → [1,2,3]; okunamazsa null. Ön sürüm eki yok sayılır. */
export function parseVersion(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** a > b ise pozitif, eşitse 0, küçükse negatif. Okunamayan sürüm en eski sayılır. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return (pa ? 1 : 0) - (pb ? 1 : 0);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** Platform/mimariye uyan kurulum dosyasının adı mı? (Juke-APM-mac-arm64.dmg, Juke-APM-Setup-win-x64.exe) */
export function assetMatches(name: string, platform: string, arch: string): boolean {
  const n = name.toLowerCase();
  if (platform === 'darwin') return n.endsWith('.dmg') && (n.includes(arch) || !/(arm64|x64)/.test(n));
  if (platform === 'win32') return n.endsWith('.exe') && (n.includes(arch) || !/(arm64|x64)/.test(n));
  return false;
}

const MAX_NOTES = 280;

/** Sürüm notlarından bantta gösterilecek ilk düz paragraf: başlıklar atlanır, Markdown işaretleri temizlenir */
function firstParagraph(body: string): string {
  const paragraphs = body.replace(/\r\n/g, '\n').split(/\n\s*\n/);
  let p = '';
  for (const raw of paragraphs) {
    const lines = raw.split('\n').filter((l) => !/^\s*#/.test(l));
    const text = lines
      .map((l) => l.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').replace(/^\s*>\s?/, ''))
      .join(' ')
      .replace(/\*\*|__|`/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      p = text;
      break;
    }
  }
  return p.length > MAX_NOTES ? `${p.slice(0, MAX_NOTES - 1).trimEnd()}…` : p;
}

/** Yalnızca güvenilir adreslere (GitHub üzerinde bu repo) izin ver: bu URL'ler tarayıcıda açılır */
export function isTrustedReleaseUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    if (u.hostname === 'github.com') return u.pathname.startsWith(`/${RELEASES_REPO}/releases/`);
    return false;
  } catch {
    return false;
  }
}

/** GitHub /releases/latest yanıtını okur; taslak, ön sürüm ya da bozuk yanıt için null */
export function parseRelease(json: unknown, platform: string, arch: string): ReleaseInfo | null {
  if (!json || typeof json !== 'object') return null;
  const r = json as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
  const parsed = parseVersion(tag);
  if (!parsed) return null;
  const pageUrl = typeof r.html_url === 'string' && isTrustedReleaseUrl(r.html_url) ? r.html_url : RELEASES_PAGE;
  let downloadUrl = pageUrl;
  if (Array.isArray(r.assets)) {
    for (const a of r.assets) {
      if (!a || typeof a !== 'object') continue;
      const { name, browser_download_url: url } = a as Record<string, unknown>;
      if (typeof name === 'string' && typeof url === 'string' && assetMatches(name, platform, arch) && isTrustedReleaseUrl(url)) {
        downloadUrl = url;
        break;
      }
    }
  }
  return {
    version: parsed.join('.'),
    pageUrl,
    downloadUrl,
    notes: typeof r.body === 'string' ? firstParagraph(r.body) : '',
    publishedAt: typeof r.published_at === 'string' ? r.published_at : null
  };
}
