import { describe, expect, it } from 'vitest';
import { setLang } from '@shared/i18n';
import { translateToast } from './toast';

describe('translateToast', () => {
  it('translates the key and nested key params in the current language', () => {
    setLang('en');
    expect(translateToast({ kind: 'ok', key: 'toast.matchSaved', params: { name: { key: 'toast.manualSession' }, apm: 161.3 } })).toEqual({
      kind: 'ok',
      text: 'Match saved: manual session · average 161.3 APM'
    });
    setLang('tr');
    expect(translateToast({ kind: 'info', key: 'toast.discarded', params: { n: 30 } }).text).toBe('Oturum 30 sn sürdü, çok kısa olduğu için kaydedilmedi.');
    setLang('en');
  });

  it('keeps unknown keys readable instead of failing', () => {
    expect(translateToast({ kind: 'warn', key: 'no.such.key' })).toEqual({ kind: 'warn', text: 'no.such.key' });
  });
});
