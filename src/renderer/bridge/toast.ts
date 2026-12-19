import type { Toast } from '@shared/bridge';
import { DICTS, t, type MessageKey } from '@shared/i18n';

/**
 * Toasts raised by the Rust core arrive as a message key plus params, so every string keeps its single
 * source in `src/shared/i18n`. A param of the form `{ key }` is translated too (for example the
 * "manual session" name in "Match saved: {name}").
 */
export interface CoreToast {
  kind: Toast['kind'];
  key: string;
  params?: Record<string, string | number | null | { key: string }>;
}

function isKey(k: string): k is MessageKey {
  return k in DICTS.en;
}

export function translateToast(raw: CoreToast): Toast {
  const vars: Record<string, string | number> = {};
  for (const [name, v] of Object.entries(raw.params ?? {})) {
    if (v === null) vars[name] = '';
    else if (typeof v === 'object') vars[name] = isKey(v.key) ? t(v.key) : v.key;
    else vars[name] = v;
  }
  return { kind: raw.kind, text: isKey(raw.key) ? t(raw.key, vars) : raw.key };
}
