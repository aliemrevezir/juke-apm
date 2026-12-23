import { EventEmitter } from 'node:events';
import { execFile, spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { log } from '../log';

export interface FocusState {
  /** Ön plan bilgisi alınabiliyor mu (macOS ve Windows) */
  known: boolean;
  /** Öndeki uygulama LoL (istemci ya da oyun) mu */
  isLoL: boolean;
  /** Öndeki uygulamanın adı */
  app: string;
  bundleId: string;
}

const LOL_BUNDLE_PREFIX = 'com.riotgames.LeagueofLegends';

/** Windows'ta oyun ve istemci süreç adları (uzantısız, küçük harf) */
const WIN_LOL_PROCESSES = new Set(['league of legends', 'leagueclient', 'leagueclientux', 'leagueclientuxrender']);

type RunFn = (cmd: string, args: string[]) => Promise<string>;
type SpawnFn = (cmd: string, args: string[]) => Pick<ChildProcess, 'stdout' | 'kill' | 'on'>;

export interface FocusWatcherOptions {
  platform?: NodeJS.Platform;
  spawn?: SpawnFn;
  /** Runs `lsappinfo` on macOS */
  run?: RunFn;
  /** Windows'ta PowerShell çökünce yeniden başlatmadan önce bekleme */
  restartDelayMs?: number;
}

/**
 * Öndeki uygulamayı izler. macOS'ta `lsappinfo` ile (izin gerektirmez) saniyede bir yoklar.
 * Windows'ta gizli, kalıcı bir PowerShell süreci öndeki pencerenin süreç adını saniyede bir satır yazar.
 * Diğer platformlarda bilinmeyen durumda kalır ve filtre uygulanmaz.
 */
export class FocusWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private state: FocusState = { known: false, isLoL: true, app: '', bundleId: '' };
  private failures = 0;
  private busy = false;

  private child: Pick<ChildProcess, 'stdout' | 'kill' | 'on'> | null = null;
  private running = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private readonly platform: NodeJS.Platform;
  private readonly spawnFn: SpawnFn;
  private readonly runFn: RunFn;
  private readonly restartDelayMs: number;

  constructor(
    private readonly intervalMs = 1000,
    opts: FocusWatcherOptions = {}
  ) {
    super();
    this.platform = opts.platform ?? process.platform;
    this.spawnFn = opts.spawn ?? ((cmd, args) => nodeSpawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    this.runFn = opts.run ?? run;
    this.restartDelayMs = opts.restartDelayMs ?? 2000;
  }

  getState(): FocusState {
    return this.state;
  }

  start(): void {
    if (this.platform === 'win32') {
      if (this.running) return;
      this.running = true;
      this.failures = 0;
      this.spawnWin();
      return;
    }
    if (this.timer || this.platform !== 'darwin') return;
    this.timer = setInterval(() => void this.poll(), this.intervalMs);
    void this.poll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.running = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const c = this.child;
    this.child = null;
    if (c) {
      try {
        c.kill();
      } catch {
        /* zaten kapanmış */
      }
    }
  }

  private spawnWin(): void {
    const encoded = Buffer.from(WIN_FOREGROUND_SCRIPT(process.pid, this.intervalMs), 'utf16le').toString('base64');
    let child: Pick<ChildProcess, 'stdout' | 'kill' | 'on'>;
    try {
      child = this.spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded]);
    } catch (err) {
      this.onWinExit(String(err));
      return;
    }
    this.child = child;
    if (child.stdout) {
      createInterface({ input: child.stdout }).on('line', (line) => {
        const next = parseWinForeground(line);
        if (!next) return;
        this.failures = 0;
        this.setState({ known: true, ...next });
      });
    }
    child.on('error', (err) => this.onWinExit(String(err)));
    child.on('exit', (code) => this.onWinExit(`çıkış kodu ${code}`));
  }

  private onWinExit(reason: string): void {
    if (!this.running || this.restartTimer) return;
    this.child = null;
    this.failures++;
    if (this.failures >= 3) {
      log('focus: PowerShell ön pencere izleyicisi çalışmıyor, filtre devre dışı', reason);
      this.running = false;
      this.setState({ known: false, isLoL: true, app: '', bundleId: '' });
      return;
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.running) this.spawnWin();
    }, this.restartDelayMs);
  }

  /** Test için: dışarıdan durum ver */
  setState(s: FocusState): void {
    const changed = s.isLoL !== this.state.isLoL || s.known !== this.state.known || s.bundleId !== this.state.bundleId;
    this.state = s;
    if (changed) this.emit('change', s);
  }

  private async poll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const asn = (await this.runFn('lsappinfo', ['front'])).trim();
      if (!asn) throw new Error('lsappinfo front boş');
      const info = await this.runFn('lsappinfo', ['info', '-only', 'bundleid', '-only', 'name', asn]);
      const next = parseLsappinfo(info);
      // Without a bundle id we cannot tell whether LoL is in front. Treat it as a failure so the filter
      // turns itself off instead of pausing the count for the whole match.
      if (!next.bundleId) throw new Error(`lsappinfo returned no bundle id: ${JSON.stringify(info.slice(0, 200))}`);
      this.failures = 0;
      this.setState({ known: true, ...next });
    } catch (err) {
      this.failures++;
      if (this.failures === 3) {
        log('focus: lsappinfo çalışmıyor, filtre devre dışı', String(err));
        this.setState({ known: false, isLoL: true, app: '', bundleId: '' });
      }
    } finally {
      this.busy = false;
    }
  }
}

/** PowerShell'in yazdığı süreç adı satırı; boşsa null (durum değişmez) */
export function parseWinForeground(line: string): Omit<FocusState, 'known'> | null {
  const app = line.trim();
  if (!app) return null;
  return { app, bundleId: app, isLoL: WIN_LOL_PROCESSES.has(app.toLowerCase()) };
}

/**
 * Öndeki pencerenin süreç adını her `intervalMs`'de bir satır yazan PowerShell betiği.
 * Ebeveyn (Juke APM) çökerse kendini kapatır, yetim kalmaz.
 */
export function WIN_FOREGROUND_SCRIPT(parentPid: number, intervalMs: number): string {
  return `$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class JukeFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
'@
while ($true) {
  if (-not (Get-Process -Id ${parentPid})) { exit 0 }
  $fgPid = 0
  [void][JukeFg]::GetWindowThreadProcessId([JukeFg]::GetForegroundWindow(), [ref]$fgPid)
  $name = ''
  if ($fgPid -ne 0) { $name = (Get-Process -Id $fgPid).ProcessName }
  [Console]::Out.WriteLine($name)
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds ${intervalMs}
}
`;
}

/**
 * Reads the app name and bundle id from `lsappinfo info` output. The key names depend on the macOS version:
 * older ones print `"CFBundleIdentifier"="…"` and `"LSDisplayName"="…"`. Newer ones (seen on 27.2.1) print
 * `bundleID="…"` and put the quoted name at the start of the first line; missing values are `[ NULL ]`.
 */
export function parseLsappinfo(out: string): Omit<FocusState, 'known'> {
  const bundleId = /(?:"CFBundleIdentifier"|\bbundleID)="([^"]*)"/.exec(out)?.[1] ?? '';
  const app = (/"LSDisplayName"="([^"]*)"/.exec(out) ?? /^\s*"([^"]*)"\s+ASN:/.exec(out))?.[1] ?? '';
  return { app, bundleId, isLoL: bundleId.startsWith(LOL_BUNDLE_PREFIX) };
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 800 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
}
