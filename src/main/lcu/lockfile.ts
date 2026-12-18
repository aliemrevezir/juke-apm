import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** League Client (LCU) lockfile içeriği: `LeagueClient:<pid>:<port>:<şifre>:<protokol>` */
export interface LcuCredentials {
  pid: number;
  port: number;
  password: string;
  protocol: 'https' | 'http';
}

export function parseLockfile(text: string): LcuCredentials | null {
  const parts = text.trim().split(':');
  if (parts.length < 5) return null;
  const pid = Number(parts[1]);
  const port = Number(parts[2]);
  const password = parts[3];
  const protocol = parts[4] === 'http' ? 'http' : parts[4] === 'https' ? 'https' : null;
  if (!Number.isInteger(pid) || !Number.isInteger(port) || port <= 0 || port > 65535 || !password || !protocol) return null;
  return { pid, port, password, protocol };
}

/**
 * Lockfile adayları. `LOL_APM_LOCKFILE` ortam değişkeni her şeyin önüne geçer.
 * macOS: /Applications/League of Legends.app/Contents/LoL/lockfile
 * Windows: C:\Riot Games\League of Legends\lockfile (ve LOCALAPPDATA altındaki kurulum)
 */
export function lockfileCandidates(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (env.LOL_APM_LOCKFILE) out.push(env.LOL_APM_LOCKFILE);
  if (platform === 'darwin') {
    out.push('/Applications/League of Legends.app/Contents/LoL/lockfile');
    if (env.HOME) out.push(join(env.HOME, 'Applications', 'League of Legends.app', 'Contents', 'LoL', 'lockfile'));
  } else if (platform === 'win32') {
    out.push('C:\\Riot Games\\League of Legends\\lockfile');
    if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, 'Riot Games', 'League of Legends', 'lockfile'));
  }
  return out;
}

/** İlk okunabilen ve geçerli lockfile'ı döndürür; istemci kapalıysa null. */
export function readLockfile(paths: string[] = lockfileCandidates(), read: (p: string) => string = (p) => readFileSync(p, 'utf8')): LcuCredentials | null {
  for (const p of paths) {
    try {
      const creds = parseLockfile(read(p));
      if (creds) return creds;
    } catch {
      /* dosya yok ya da okunamıyor: sıradaki aday */
    }
  }
  return null;
}
