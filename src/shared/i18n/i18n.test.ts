import { afterEach, describe, expect, it } from 'vitest';
import { DICTS, DEFAULT_LANG, getLang, locale, placeholders, setLang, t } from './index';
import { DEFAULT_SETTINGS } from '../types';

afterEach(() => setLang('en'));

describe('i18n', () => {
  it('English is the default, in the module and in the settings', () => {
    expect(DEFAULT_LANG).toBe('en');
    expect(getLang()).toBe('en');
    expect(DEFAULT_SETTINGS.language).toBe('en');
  });

  it('both dictionaries have the same keys', () => {
    expect(Object.keys(DICTS.tr).sort()).toEqual(Object.keys(DICTS.en).sort());
  });

  it('every message has the same placeholders in both languages', () => {
    for (const key of Object.keys(DICTS.en) as Array<keyof typeof DICTS.en>) {
      expect(placeholders(DICTS.tr[key]), key).toEqual(placeholders(DICTS.en[key]));
    }
  });

  it('no message is empty', () => {
    for (const lang of ['en', 'tr'] as const) {
      for (const [key, value] of Object.entries(DICTS[lang])) expect(value.trim(), `${lang}:${key}`).not.toBe('');
    }
  });

  it('English messages contain no Turkish letters (except the language name)', () => {
    for (const [key, value] of Object.entries(DICTS.en)) {
      if (key === 'lang.tr') continue;
      expect(value, key).not.toMatch(/[çğıöşüÇĞİÖŞÜ]/);
    }
  });

  it('fills placeholders and follows the active language', () => {
    expect(t('history.sub', { n: 6 })).toBe('6 records. Click a row to open the match.');
    setLang('tr');
    expect(t('history.sub', { n: 6 })).toBe('6 kayıt. Satıra tıklayınca maç detayı açılır.');
    expect(locale()).toBe('tr-TR');
  });

  it('an unknown language falls back to English', () => {
    setLang('tr');
    setLang('de');
    expect(getLang()).toBe('en');
    expect(t('nav.live')).toBe('Live');
  });

  it('leaves unknown placeholders as they are', () => {
    expect(t('stats.minutes', {})).toBe('{n} min');
  });
});
