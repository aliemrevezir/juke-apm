import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateLegacyData } from './migrate';

function setup(): { legacy: string; target: string } {
  const root = mkdtempSync(join(tmpdir(), 'juke-migrate-'));
  return { legacy: join(root, 'lol-apm-cpc'), target: join(root, 'juke-apm') };
}

function seedLegacy(legacy: string): void {
  mkdirSync(join(legacy, 'matches'), { recursive: true });
  writeFileSync(join(legacy, 'matches', 'index.json'), '[{"id":"m1"}]');
  writeFileSync(join(legacy, 'matches', 'm1.json'), '{"id":"m1"}');
  writeFileSync(join(legacy, 'settings.json'), '{"old":true}');
}

describe('migrateLegacyData', () => {
  it('hedef boşsa eski veriyi kopyalar, kaynağı yerinde bırakır', () => {
    const { legacy, target } = setup();
    seedLegacy(legacy);
    expect(migrateLegacyData(target, legacy)).toBe('migrated');
    expect(readFileSync(join(target, 'matches', 'm1.json'), 'utf8')).toBe('{"id":"m1"}');
    expect(readFileSync(join(target, 'settings.json'), 'utf8')).toBe('{"old":true}');
    expect(existsSync(join(legacy, 'settings.json'))).toBe(true);
  });

  it('hedefte veri varsa dokunmaz', () => {
    const { legacy, target } = setup();
    seedLegacy(legacy);
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'settings.json'), '{"new":true}');
    expect(migrateLegacyData(target, legacy)).toBe('skipped');
    expect(readFileSync(join(target, 'settings.json'), 'utf8')).toBe('{"new":true}');
    expect(existsSync(join(target, 'matches'))).toBe(false);
  });

  it('hedefte yalnızca log dosyası varsa yine taşır', () => {
    const { legacy, target } = setup();
    seedLegacy(legacy);
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'juke-apm.log'), 'x');
    expect(migrateLegacyData(target, legacy)).toBe('migrated');
    expect(existsSync(join(target, 'matches', 'index.json'))).toBe(true);
  });

  it('kaynak yoksa atlar', () => {
    const { legacy, target } = setup();
    expect(migrateLegacyData(target, legacy)).toBe('skipped');
  });

  it('kopyalama hatasında fırlatmaz, failed döner', () => {
    const { legacy, target } = setup();
    seedLegacy(legacy);
    // hedef yolu bir dosya: içine klasör kopyalanamaz
    writeFileSync(target, 'bir dosya');
    expect(migrateLegacyData(target, legacy)).toBe('failed');
  });
});
