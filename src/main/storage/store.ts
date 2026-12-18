import { mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { MatchRecord, MatchSummary, Settings } from '@shared/types';
import { DEFAULT_SETTINGS } from '@shared/types';
import { toSummary } from '@shared/metrics/summarize';
import { log } from '../log';

/**
 * Maç kayıtları: <userData>/matches/<id>.json (tam kayıt) + index.json (özet listesi).
 * Index bozuk/eksikse klasör taranarak yeniden kurulur.
 */
export class MatchStore {
  private readonly dir: string;
  private readonly indexPath: string;
  private index: MatchSummary[] = [];

  constructor(userData: string) {
    this.dir = join(userData, 'matches');
    this.indexPath = join(this.dir, 'index.json');
    mkdirSync(this.dir, { recursive: true });
    this.load();
  }

  getDir(): string {
    return this.dir;
  }

  list(): MatchSummary[] {
    return this.index.slice().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  get(id: string): MatchRecord | null {
    if (!/^[\w-]+$/.test(id)) return null;
    const p = join(this.dir, `${id}.json`);
    if (!existsSync(p)) return null;
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as MatchRecord;
    } catch (e) {
      log('store: kayıt okunamadı', id, String(e));
      return null;
    }
  }

  save(rec: MatchRecord): MatchSummary {
    writeAtomic(join(this.dir, `${rec.id}.json`), JSON.stringify(rec));
    const summary = toSummary(rec);
    this.index = this.index.filter((s) => s.id !== rec.id).concat(summary);
    this.writeIndex();
    log('store: kaydedildi', rec.id, { durationSec: rec.durationSec, apmAvg: rec.apm.avg });
    return summary;
  }

  remove(id: string): boolean {
    if (!/^[\w-]+$/.test(id)) return false;
    const p = join(this.dir, `${id}.json`);
    try {
      if (existsSync(p)) unlinkSync(p);
    } catch (e) {
      log('store: silinemedi', id, String(e));
      return false;
    }
    this.index = this.index.filter((s) => s.id !== id);
    this.writeIndex();
    return true;
  }

  rebuildIndex(): void {
    const out: MatchSummary[] = [];
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json') || f === 'index.json') continue;
      try {
        out.push(toSummary(JSON.parse(readFileSync(join(this.dir, f), 'utf8')) as MatchRecord));
      } catch (e) {
        log('store: index yeniden kurulurken atlandı', f, String(e));
      }
    }
    this.index = out;
    this.writeIndex();
  }

  private load(): void {
    try {
      if (existsSync(this.indexPath)) {
        this.index = JSON.parse(readFileSync(this.indexPath, 'utf8')) as MatchSummary[];
        const files = readdirSync(this.dir).filter((f) => f.endsWith('.json') && f !== 'index.json').length;
        if (files !== this.index.length) this.rebuildIndex();
        return;
      }
    } catch (e) {
      log('store: index okunamadı, yeniden kuruluyor', String(e));
    }
    this.rebuildIndex();
  }

  private writeIndex(): void {
    writeAtomic(this.indexPath, JSON.stringify(this.index));
  }
}

export class SettingsStore {
  private readonly path: string;
  private settings: Settings;

  constructor(userData: string) {
    mkdirSync(userData, { recursive: true });
    this.path = join(userData, 'settings.json');
    this.settings = { ...DEFAULT_SETTINGS };
    try {
      if (existsSync(this.path)) this.settings = { ...DEFAULT_SETTINGS, ...(JSON.parse(readFileSync(this.path, 'utf8')) as Partial<Settings>) };
    } catch (e) {
      log('settings okunamadı, varsayılanlar', String(e));
    }
  }

  get(): Settings {
    return { ...this.settings };
  }

  update(patch: Partial<Settings>): Settings {
    this.settings = { ...this.settings, ...patch };
    writeAtomic(this.path, JSON.stringify(this.settings, null, 2));
    return this.get();
  }
}

function writeAtomic(path: string, data: string): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}
