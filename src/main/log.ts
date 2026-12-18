import { app } from 'electron';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

let logPath: string | null = null;

export function initLog(): string {
  const dir = app.getPath('userData');
  mkdirSync(dir, { recursive: true });
  logPath = join(dir, 'juke-apm.log');
  return logPath;
}

export function log(...parts: unknown[]): void {
  const line = `${new Date().toISOString()} ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}`;
  console.log(line);
  if (logPath) {
    try {
      appendFileSync(logPath, line + '\n');
    } catch {
      /* log yazılamazsa sessiz geç */
    }
  }
}
