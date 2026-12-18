import { describe, expect, it, vi } from 'vitest';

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
    setBounds(...a: unknown[]) { this.rec('setBounds', a); }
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
      getCursorScreenPoint: () => ({ x: 10, y: 10 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })
    }
  };
});

import { OVERLAY_HEIGHT, OVERLAY_WIDTH, OverlayWindow } from './window';

describe('OverlayWindow', () => {
  it('oyunun tam ekran katmanının (screen-saver) bir üstünde, odak almadan, tıklamaları geçirerek gösterir', () => {
    const ov = new OverlayWindow('/p.js', undefined, '/r');
    ov.setVisible(true);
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

  it('gizle/göster döngüsünde pencere yeniden yaratılmaz ve seviye her gösterimde yeniden verilir', () => {
    created.length = 0;
    const ov = new OverlayWindow('/p.js', undefined, '/r');
    ov.setVisible(true);
    ov.setVisible(false);
    ov.setVisible(true);
    expect(created).toHaveLength(1);
    const names = created[0].calls.map(([n]) => n);
    expect(names.filter((n) => n === 'showInactive')).toHaveLength(2);
    expect(names.filter((n) => n === 'setAlwaysOnTop').length).toBeGreaterThanOrEqual(3);
  });
});
