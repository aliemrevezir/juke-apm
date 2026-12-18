import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { log } from '../log';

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

/**
 * Oyun içi overlay penceresi: şeffaf, çerçevesiz, odak almaz, tıklamaları alttaki oyuna geçirir,
 * oyunun tam ekran katmanının bir üstünde durur. Sağ üst köşede sabit.
 */
export class OverlayWindow {
  private win: BrowserWindow | null = null;

  constructor(
    private readonly preloadPath: string,
    private readonly rendererUrl: string | undefined,
    private readonly rendererDir: string
  ) {}

  isVisible(): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.isVisible();
  }

  setVisible(visible: boolean): void {
    if (visible) this.show();
    else this.hide();
  }

  private show(): void {
    if (!this.win || this.win.isDestroyed()) this.win = this.create();
    if (this.win.isVisible()) return;
    this.place();
    // showInactive: oyundan odak çalmaz. Seviye her gösterimde yeniden verilir (gizle/göster sonrası korunmayabilir).
    this.win.setAlwaysOnTop(true, OVERLAY_LEVEL, OVERLAY_RELATIVE_LEVEL);
    this.win.showInactive();
    log('overlay: gösterildi');
  }

  private hide(): void {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    this.win.hide();
    log('overlay: gizlendi');
  }

  destroy(): void {
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }

  /** Fare imlecinin bulunduğu ekranın sağ üst köşesi (oyun hangi ekrandaysa oraya) */
  private place(): void {
    if (!this.win) return;
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const area = display.workArea;
    this.win.setBounds({ x: area.x + area.width - OVERLAY_WIDTH - MARGIN, y: area.y + MARGIN, width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT });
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
