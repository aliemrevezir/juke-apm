import { getLang, locale, setLang, type Lang } from '@shared/i18n';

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
