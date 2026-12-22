import { BrowserWindow, screen, type Display } from 'electron';
import { join } from 'node:path';
import { log } from '../log';
import { findGameWindow, type Rect } from './gameWindow';

export const OVERLAY_WIDTH = 236;
export const OVERLAY_HEIGHT = 118;
/**
 * Pencere seviyesi. LoL oyun penceresi macOS'ta tam ekranda kCGScreenSaverWindowLevel (1000) katmanında çizilir
 * (CGWindowList ile gözlendi). Overlay de 1000'de olursa aynı katmanda en son öne gelen üstte kalır ve oyun
 * her kendini öne aldığında overlay altta kaybolur. Bu yüzden 'screen-saver' + 1 = 1001.
 */
export const OVERLAY_LEVEL = 'screen-saver' as const;
export const OVERLAY_RELATIVE_LEVEL = 1;
const MARGIN = 12;
/** While the overlay is up, check this often whether the game moved to another display */
export const RELOCATE_MS = 10_000;

/**
 * Oyun içi overlay penceresi: şeffaf, çerçevesiz, odak almaz, tıklamaları alttaki oyuna geçirir,
 * oyunun tam ekran katmanının bir üstünde durur. Oyunun olduğu ekranın sağ üst köşesinde sabit.
 */
export class OverlayWindow {
  private win: BrowserWindow | null = null;
  /** Last requested visibility; showing waits until the game's display is known */
  private wanted = false;
  /** Where the game was last seen, for when the lookup fails */
  private lastRect: Rect | null = null;
  private locating = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly preloadPath: string,
    private readonly rendererUrl: string | undefined,
    private readonly rendererDir: string,
    private readonly locate: () => Promise<Rect | null> = () => findGameWindow()
  ) {}

  isVisible(): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.isVisible();
  }

  setVisible(visible: boolean): void {
    this.wanted = visible;
    if (!visible) {
      this.stopTimer();
      this.hide();
      return;
    }
    if (!this.timer) this.timer = setInterval(() => void this.update(), RELOCATE_MS);
    if (!this.isVisible()) void this.update();
  }

  /** Finds the game's display, then shows the overlay there or moves it there */
  private async update(): Promise<void> {
    if (this.locating) return;
    this.locating = true;
    let rect: Rect | null = null;
    try {
      rect = await this.locate();
    } catch {
      /* handled as not found */
    } finally {
      this.locating = false;
    }
    if (rect) this.lastRect = rect;
    if (!this.wanted) return;
    if (this.isVisible()) {
      // Not found this time: stay where we are
      if (rect) this.place(displayOf(rect));
      return;
    }
    // Never the cursor's display: the mouse can be anywhere when the overlay comes up
    const display = this.lastRect ? displayOf(this.lastRect) : screen.getPrimaryDisplay();
    this.show(display);
    log('overlay: gösterildi', { display: display.id, source: rect ? 'game-window' : this.lastRect ? 'last-known' : 'primary' });
  }

  private show(display: Display): void {
    if (!this.win || this.win.isDestroyed()) this.win = this.create();
    this.place(display);
    // showInactive: oyundan odak çalmaz. Seviye her gösterimde yeniden verilir (gizle/göster sonrası korunmayabilir).
    this.win.setAlwaysOnTop(true, OVERLAY_LEVEL, OVERLAY_RELATIVE_LEVEL);
    this.win.showInactive();
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private hide(): void {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    this.win.hide();
    log('overlay: gizlendi');
  }

  destroy(): void {
    this.wanted = false;
    this.stopTimer();
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }

  /** Top right corner of the display; does nothing when already there */
  private place(display: Display): void {
    if (!this.win) return;
    const area = display.workArea;
    const next = { x: area.x + area.width - OVERLAY_WIDTH - MARGIN, y: area.y + MARGIN, width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT };
    const cur = this.win.getBounds();
    if (cur.x === next.x && cur.y === next.y) return;
    this.win.setBounds(next);
  }

  private create(): BrowserWindow {
    const w = new BrowserWindow({
      width: OVERLAY_WIDTH,
      height: OVERLAY_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      // macOS: NSPanel tam ekran alanlarının üstünde de durabilir
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      title: 'Juke APM Overlay',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    });
    w.setAlwaysOnTop(true, OVERLAY_LEVEL, OVERLAY_RELATIVE_LEVEL);
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Tıklamalar oyuna geçsin
    w.setIgnoreMouseEvents(true);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.on('closed', () => {
      this.win = null;
    });
    if (this.rendererUrl) void w.loadURL(`${this.rendererUrl}/overlay.html`);
    else void w.loadFile(join(this.rendererDir, 'overlay.html'));
    return w;
  }
}

function displayOf(rect: Rect): Display {
  // Windows reports physical pixels, Electron's display list uses DIPs
  return screen.getDisplayMatching(process.platform === 'win32' ? screen.screenToDipRect(null, rect) : rect);
}
