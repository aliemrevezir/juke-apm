/**
 * Overlay ne zaman görünür? Saf karar: ayar açık, maç oynanıyor (oyun saati akıyor, yükleme ekranı değil)
 * ve LoL önde (ön plan bilinmiyorsa, örn. Windows, engel sayılmaz).
 */
export interface OverlayInputs {
  enabled: boolean;
  /** Oyun başladı (saat akıyor) ve henüz bitmedi */
  running: boolean;
  focusKnown: boolean;
  focusIsLoL: boolean;
}

export function shouldShowOverlay(i: OverlayInputs): boolean {
  if (!i.enabled || !i.running) return false;
  if (i.focusKnown && !i.focusIsLoL) return false;
  return true;
}

/** Odak kısa süreliğine LoL'den çıkınca (bildirim, anlık alt-tab) overlay titremesin diye gizleme gecikmesi */
export const HIDE_GRACE_MS = 1500;

export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

/**
 * Görünürlüğü uygular. Göster hemen; gizle ise yalnızca odak kaybından geliyorsa
 * HIDE_GRACE_MS sonra (arada tekrar göster gelirse iptal). Ayar kapandı / maç bitti gibi
 * kesin durumlarda `immediate` ile anında gizlenir.
 */
export class VisibilityGate {
  private pending: unknown = null;

  constructor(
    private readonly apply: (visible: boolean) => void,
    private readonly timers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as NodeJS.Timeout) },
    private readonly graceMs = HIDE_GRACE_MS
  ) {}

  set(visible: boolean, immediate = false): void {
    if (visible) {
      this.cancel();
      this.apply(true);
      return;
    }
    if (immediate) {
      this.cancel();
      this.apply(false);
      return;
    }
    if (this.pending !== null) return;
    this.pending = this.timers.set(() => {
      this.pending = null;
      this.apply(false);
    }, this.graceMs);
  }

  cancel(): void {
    if (this.pending !== null) this.timers.clear(this.pending);
    this.pending = null;
  }
}
