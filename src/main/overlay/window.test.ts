import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../log', () => ({ log: () => undefined }));

const created: Array<{ opts: Record<string, unknown>; calls: Array<[string, unknown[]]> }> = [];
vi.mock('electron', () => {
  class FakeWindow {
    private visible = false;
    readonly calls: Array<[string, unknown[]]> = [];
    readonly webContents = { setWindowOpenHandler: () => undefined, on: () => undefined };
    constructor(opts: Record<string, unknown>) {
      created.push({ opts, calls: this.calls });
    }
    private rec(name: string, args: unknown[]) {
      this.calls.push([name, args]);
    }
    setAlwaysOnTop(...a: unknown[]) { this.rec('setAlwaysOnTop', a); }
    setVisibleOnAllWorkspaces(...a: unknown[]) { this.rec('setVisibleOnAllWorkspaces', a); }
    setIgnoreMouseEvents(...a: unknown[]) { this.rec('setIgnoreMouseEvents', a); }
    private bounds = { x: -1, y: -1 };
    getBounds() { return this.bounds; }
    setBounds(b: { x: number; y: number }) { this.bounds = b; this.rec('setBounds', [b]); }
    showInactive() { this.visible = true; this.rec('showInactive', []); }
    show() { this.visible = true; this.rec('show', []); }
    hide() { this.visible = false; this.rec('hide', []); }
    isVisible() { return this.visible; }
    isDestroyed() { return false; }
    destroy() { this.rec('destroy', []); }
    on() { return this; }
    loadFile() { return Promise.resolve(); }
    loadURL() { return Promise.resolve(); }
  }
  return {
    BrowserWindow: FakeWindow,
    screen: {
      screenToDipRect: (_w: unknown, rect: unknown) => rect,
      // Main display on the left, second display to its right
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      getDisplayMatching: (rect: { x: number }) => ({ workArea: { x: rect.x >= 1920 ? 1920 : 0, y: 0, width: 1920, height: 1080 } })
    }
  };
});

import { OVERLAY_HEIGHT, OVERLAY_WIDTH, OverlayWindow, RELOCATE_MS } from './window';
import { findGameWindow, parseRect, type Rect } from './gameWindow';

const flush = () => vi.advanceTimersByTimeAsync(0);
const notFound = async () => null;
const onSecond: Rect = { x: 1920, y: 0, width: 1920, height: 1080 };
const onMain: Rect = { x: 0, y: 0, width: 1920, height: 1080 };

beforeEach(() => {
  created.length = 0;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('OverlayWindow', () => {
  it('oyunun tam ekran katmanının (screen-saver) bir üstünde, odak almadan, tıklamaları geçirerek gösterir', async () => {
    const ov = new OverlayWindow('/p.js', undefined, '/r', notFound);
    ov.setVisible(true);
    await flush();
    expect(created).toHaveLength(1);
    const { opts, calls } = created[0];
    expect(opts).toMatchObject({ focusable: false, transparent: true, frame: false, skipTaskbar: true });
    const tops = calls.filter(([n]) => n === 'setAlwaysOnTop').map(([, a]) => a);
    expect(tops.length).toBeGreaterThan(0);
    // Hepsi 1000 + 1: LoL penceresi 1000'de, eşit katmanda overlay altta kalıyordu
    for (const a of tops) expect(a).toEqual([true, 'screen-saver', 1]);
    expect(calls).toContainEqual(['setIgnoreMouseEvents', [true]]);
    expect(calls.map(([n]) => n)).toContain('showInactive');
    expect(calls.map(([n]) => n)).not.toContain('show');
    // Sağ üst köşe
    expect(calls).toContainEqual(['setBounds', [{ x: 1920 - OVERLAY_WIDTH - 12, y: 12, width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT }]]);
    expect(ov.isVisible()).toBe(true);
  });

  it('gizle/göster döngüsünde pencere yeniden yaratılmaz ve seviye her gösterimde yeniden verilir', async () => {
    const ov = new OverlayWindow('/p.js', undefined, '/r', notFound);
    ov.setVisible(true);
    await flush();
    ov.setVisible(false);
    ov.setVisible(true);
    await flush();
    expect(created).toHaveLength(1);
    const names = created[0].calls.map(([n]) => n);
    expect(names.filter((n) => n === 'showInactive')).toHaveLength(2);
    expect(names.filter((n) => n === 'setAlwaysOnTop').length).toBeGreaterThanOrEqual(3);
  });

  const xs = () => created[0].calls.filter(([n]) => n === 'setBounds').map(([, a]) => (a[0] as Rect).x);
  const corner = (displayX: number) => displayX + 1920 - OVERLAY_WIDTH - 12;

  it("goes to the game's display, follows the game, and remembers it when the lookup fails", async () => {
    let game: Rect | null = onSecond;
    const ov = new OverlayWindow('/p.js', undefined, '/r', async () => game);
    ov.setVisible(true);
    expect(ov.isVisible()).toBe(false); // not before the display is known
    await flush();
    expect(ov.isVisible()).toBe(true);
    expect(xs()).toEqual([corner(1920)]);
    game = null; // not found this time: stay
    await vi.advanceTimersByTimeAsync(RELOCATE_MS);
    expect(xs()).toEqual([corner(1920)]);
    game = onMain;
    await vi.advanceTimersByTimeAsync(RELOCATE_MS);
    expect(xs()).toEqual([corner(1920), corner(0)]);
    game = onSecond;
    await vi.advanceTimersByTimeAsync(RELOCATE_MS);
    ov.setVisible(false);
    game = null;
    ov.setVisible(true);
    await flush();
    expect(ov.isVisible()).toBe(true);
    expect(xs().at(-1)).toBe(corner(1920));
    ov.destroy();
  });

  it('stays hidden when it is turned off while the game window is being looked up', async () => {
    let done: (r: Rect | null) => void = () => undefined;
    const ov = new OverlayWindow('/p.js', undefined, '/r', () => new Promise((r) => (done = r)));
    ov.setVisible(true);
    ov.setVisible(false);
    done(onSecond);
    await flush();
    expect(ov.isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('findGameWindow', () => {
  it('parses positions, including displays left of or above the main one', () => {
    expect(parseRect('-1920,-200,1920,1080\n')).toEqual({ x: -1920, y: -200, width: 1920, height: 1080 });
    expect(parseRect('')).toBeNull();
    expect(parseRect('0,0,0,0')).toBeNull();
  });
  it('returns null when the lookup fails or the platform is not supported', async () => {
    const fail = () => Promise.reject(new Error('nope'));
    expect(await findGameWindow('darwin', fail)).toBeNull();
    expect(await findGameWindow('linux', fail)).toBeNull();
    expect(await findGameWindow('win32', async () => '10,20,300,400\r\n')).toEqual({ x: 10, y: 20, width: 300, height: 400 });
  });
});
