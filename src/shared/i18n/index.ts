/**
 * Minimal i18n: two dictionaries, one active language per process (main, window, overlay).
 * English is the default; the language follows Settings.language.
 */
import { en, type MessageKey } from './en';
import { tr } from './tr';

export type Lang = 'en' | 'tr';
export type { MessageKey };

export const LANGS: readonly Lang[] = ['en', 'tr'];
export const DEFAULT_LANG: Lang = 'en';
export const DICTS: Record<Lang, Record<MessageKey, string>> = { en, tr };

let current: Lang = DEFAULT_LANG;

export function isLang(x: unknown): x is Lang {
  return x === 'en' || x === 'tr';
}

/** Sets the active language; unknown values fall back to English. Returns true when it changed. */
export function setLang(lang: unknown): boolean {
  const next = isLang(lang) ? lang : DEFAULT_LANG;
  if (next === current) return false;
  current = next;
  return true;
}

export function getLang(): Lang {
  return current;
}

/** BCP 47 tag for Intl / toLocaleString */
export function locale(lang: Lang = current): string {
  return lang === 'tr' ? 'tr-TR' : 'en-US';
}

export type Vars = Record<string, string | number>;

/** Looks up `key` in the active language and fills `{name}` placeholders from `vars`. */
export function t(key: MessageKey, vars?: Vars, lang: Lang = current): string {
  const s = DICTS[lang][key] ?? DICTS.en[key] ?? key;
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

/** Placeholder names used in a message, sorted (for the parity test) */
export function placeholders(s: string): string[] {
  return [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}
