import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export type MigrateResult = 'migrated' | 'skipped' | 'failed';

/** Klasörde kullanıcı verisi (ayar ya da maç listesi) var mı */
function hasData(dir: string): boolean {
  return existsSync(join(dir, 'settings.json')) || existsSync(join(dir, 'matches', 'index.json'));
}

/**
 * "LoL APM" → "Juke APM" yeniden adlandırması: eski veri klasörünü yenisine bir kez kopyalar.
 * Hedefte zaten veri varsa dokunmaz, var olan dosyaların üzerine yazmaz, kaynağı silmez.
 * Hiçbir durumda fırlatmaz; açılış bir taşıma hatası yüzünden durmamalı.
 */
export function migrateLegacyData(userData: string, legacyDir: string): MigrateResult {
  try {
    if (!hasData(legacyDir) || hasData(userData)) return 'skipped';
    cpSync(legacyDir, userData, { recursive: true, force: false, errorOnExist: false });
    return 'migrated';
  } catch {
    return 'failed';
  }
}
