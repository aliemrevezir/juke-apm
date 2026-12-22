// Static build of the UI (both pages) with relative asset paths, independent of electron-vite:
// npm run build:renderer → dist-renderer/ (kept out of out/, which electron-builder packages).
// This is what a Tauri shell will load as its frontend; the bridge picks the runtime at start
// (src/renderer/bridge).
import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { rendererAlias, rendererInput, rendererPlugins, rendererRoot, root } from './renderer.vite';

export default defineConfig({
  root: rendererRoot,
  base: './',
  plugins: rendererPlugins(),
  resolve: { alias: rendererAlias },
  build: {
    outDir: resolve(root, 'dist-renderer'),
    emptyOutDir: true,
    rollupOptions: { input: rendererInput }
  }
});
