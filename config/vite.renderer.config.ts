// Static build of the UI (both pages) with relative asset paths: npm run build:renderer → dist-renderer/.
// This is what the app loads as its frontend.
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
