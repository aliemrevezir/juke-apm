// One renderer (UI) build definition for both uses: the static build that the app loads (npm run
// build:renderer) and the in-browser mock (npm run dev:browser).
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
