import { getLang, locale, setLang, t, type Lang } from '@shared/i18n';

/** Sets the module language from the settings before children render, and keeps <html lang> in step. */
export function useLang(lang: Lang | undefined): Lang {
  if (lang) setLang(lang);
  const current = getLang();
  if (typeof document !== 'undefined' && document.documentElement.lang !== current) document.documentElement.lang = current;
  return current;
}

/** "Dec 02, 15:53" / "02 Ara 15:53" */
export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString(locale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

/** "2,164" / "2.164", "0.64" / "0,64" */
export function fmtNum(n: number): string {
  return n.toLocaleString(locale(), { maximumFractionDigits: 2 });
}

/** "55%" / "%55" */
export function fmtPct(n: number): string {
  return t('common.pct', { n: fmtNum(n) });
}

/** "Dec 2" / "2 Ara"; also takes the YYYY-MM-DD days of trendByDay (local dates) */
export function fmtShortDate(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T12:00` : iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

/** "Today", "Yesterday", then "Monday, December 21" */
export function fmtDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((midnight(now) - midnight(d)) / 86_400_000);
  if (ago === 0) return t('history.today');
  if (ago === 1) return t('history.yesterday');
  return d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
