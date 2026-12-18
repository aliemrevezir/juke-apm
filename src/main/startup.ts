/** Uygulamayı pencere açmadan, yalnız tepside başlatma bayrağı (ör. LoL istemcisiyle otomatik başlatma). */
export const HIDDEN_FLAG = '--hidden';

/** Komut satırında `--hidden` varsa pencere açılmaz, uygulama tepside bekler. */
export function shouldStartHidden(argv: readonly string[]): boolean {
  return argv.includes(HIDDEN_FLAG);
}
