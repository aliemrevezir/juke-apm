/**
 * Maç sonu paylaşım kartının verisi (saf fonksiyonlar; çizim renderer'da).
 *
 * Markalama kuralı: kartta oyunun ya da yayıncısının adı, logosu, görseli yer almaz.
 * Şampiyon adı kullanıcının kendi maç verisi olduğu için kalır.
 */
import type { MatchRecord } from './types';
import { gameModeLabel } from './liveclient/parse';
import { formatDuration } from './metrics/summarize';
import { locale, t } from './i18n';

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1350; // 4:5, Instagram ve TikTok akışı
export const SHARE_CARD_BRAND = 'Juke APM';
/** Kartı gören kişinin uygulamayı bulabilmesi için marka satırında yazan adres */
export const SHARE_CARD_SITE = 'jukelab.app';

/** Kartta görünmemesi gereken ifadeler (mod etiketi gibi serbest metinlere karşı son kontrol) */
const BANNED = /league of legends|\blol\b|riot/i;

export interface ShareCardData {
  /** Başlık: şampiyon adı, yoksa seçili dilde "Manual session" */
  title: string;
  champion: string | null;
  apmAvg: number;
  apmPeak: number;
  cpsAvg: number;
  cpsPeak: number;
  /** "8/2/11" ya da null */
  kda: string | null;
  result: 'Win' | 'Lose' | null;
  /** Sonucun seçili dildeki adı ("Win" / "Galibiyet") */
  resultLabel: string | null;
  /** "27:41" */
  duration: string;
  /** "ARAM" gibi; bilinmiyorsa null */
  mode: string | null;
  /** Seçili dilde kısa tarih: "Dec 2, 2026" / "2 Ara 2026" */
  date: string;
  brand: string;
  /** "jukelab.app" */
  site: string;
  fileName: string;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Yasaklı ifade içeren metni gösterme */
function safeText(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  if (!t || t === '-' || BANNED.test(t)) return null;
  return t;
}

/** Dosya adı için küçük harf, ASCII, tireli kısa ad ("Kai'Sa" → "kaisa", "Dr. Mundo" → "dr-mundo") */
export function slugify(s: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', İ: 'i' };
  const out = s
    .replace(/[çğıöşüİ]/gi, (c) => map[c] ?? map[c.toLowerCase()] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return out || 'match';
}

/** juke-apm-<şampiyon>-<YYYY-MM-DD>.png (yerel tarih) */
export function shareCardFileName(champion: string | null, startedAt: Date): string {
  const d = `${startedAt.getFullYear()}-${pad(startedAt.getMonth() + 1)}-${pad(startedAt.getDate())}`;
  return `juke-apm-${slugify(champion ?? t('card.fileManual'))}-${d}.png`;
}

/** "Dec 2, 2026" (en) / "2 Ara 2026" (tr) */
function shortDate(d: Date): string {
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(d).replace(/\.$/, '');
}

export function buildShareCard(rec: MatchRecord): ShareCardData {
  const started = new Date(rec.startedAt);
  const champion = safeText(rec.game?.champion);
  const g = rec.game;
  return {
    title: champion ?? t('common.manualSession'),
    champion,
    apmAvg: Math.round(rec.apm.avg),
    apmPeak: Math.round(rec.apm.peak60),
    cpsAvg: Math.round(rec.cps.avg * 10) / 10,
    cpsPeak: Math.round(rec.cps.peak1),
    kda: g ? `${g.kills}/${g.deaths}/${g.assists}` : null,
    result: g?.result ?? null,
    resultLabel: g?.result === 'Win' ? t('common.win') : g?.result === 'Lose' ? t('common.loss') : null,
    duration: formatDuration(rec.durationSec),
    mode: g ? safeText(gameModeLabel(g.gameMode)) : null,
    date: shortDate(started),
    brand: SHARE_CARD_BRAND,
    site: SHARE_CARD_SITE,
    fileName: shareCardFileName(champion, started)
  };
}

/** `share_card_saved` olayının özellikleri: kişisel bilgi yok (Riot ID, oyuncu adları gönderilmez) */
export function shareCardEventProps(rec: MatchRecord): { champion: string | null; apm_avg: number; apm_peak: number } {
  const d = buildShareCard(rec);
  return { champion: d.champion, apm_avg: d.apmAvg, apm_peak: d.apmPeak };
}
