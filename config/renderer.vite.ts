// One renderer (UI) build definition shared by every runtime: electron-vite (Electron), plain Vite for the
// in-browser mock (npm run dev:browser) and plain Vite for the static build a Tauri shell will load
// (npm run build:renderer). See docs/tauri-migration-plan.md, phase 1.
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export const root = resolve(__dirname, '..');
export const rendererRoot = resolve(root, 'src/renderer');

export const rendererAlias = {
  '@shared': resolve(root, 'src/shared'),
  '@renderer': rendererRoot
};

/** The two pages: the main window and the in-game overlay. */
export const rendererInput = {
  index: resolve(rendererRoot, 'index.html'),
  overlay: resolve(rendererRoot, 'overlay.html')
};

export function rendererPlugins() {
  return [react()];
}
