import { execFile } from 'node:child_process';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type RunFn = (cmd: string, args: string[]) => Promise<string>;

/**
 * Finds where the game window is, so the overlay can go on the same display. Reads only the window's position:
 * no window titles or contents, so macOS asks for no permission. The game client is matched on its own, because
 * the League launcher can sit on another display during a match.
 *
 * macOS returns points in global display space, the same space Electron's `screen` uses.
 * Windows returns physical pixels; the caller converts them with `screen.screenToDipRect`.
 */
export async function findGameWindow(platform: NodeJS.Platform = process.platform, runFn: RunFn = run): Promise<Rect | null> {
  try {
    if (platform === 'darwin') return parseRect(await runFn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT]));
    if (platform === 'win32') {
      const encoded = Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64');
      return parseRect(await runFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded]));
    }
  } catch {
    /* not found: the caller falls back */
  }
  return null;
}

/** `x,y,width,height`; anything else, or an empty window, is null */
export function parseRect(out: string): Rect | null {
  const m = /^(-?\d+),(-?\d+),(\d+),(\d+)$/.exec(out.trim());
  if (!m) return null;
  const [x, y, width, height] = m.slice(1).map(Number);
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Largest on-screen window of the game client (1 = kCGWindowListOptionOnScreenOnly) */
const MAC_SCRIPT = `
ObjC.import('CoreGraphics');
ObjC.import('AppKit');
const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) || [];
let best = null;
for (const w of list) {
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID);
  if (app.isNil() || ObjC.unwrap(app.bundleIdentifier) !== 'com.riotgames.LeagueofLegends.GameClient') continue;
  const b = w.kCGWindowBounds;
  if (!best || b.Width * b.Height > best.Width * best.Height) best = b;
}
best ? [best.X, best.Y, best.Width, best.Height].map(Math.round).join(',') : '';
`;

const WIN_SCRIPT = `$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class JukeWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  public static string Bounds(IntPtr hWnd) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    RECT r;
    if (!GetWindowRect(hWnd, out r)) return "";
    return r.L + "," + r.T + "," + (r.R - r.L) + "," + (r.B - r.T);
  }
}
'@
$p = Get-Process -Name 'League of Legends' | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) { [Console]::Out.WriteLine([JukeWin]::Bounds($p.MainWindowHandle)) }
`;

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 5000, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
}
