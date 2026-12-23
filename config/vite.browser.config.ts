// Try the UI in a browser, without the app: npm run dev:browser (window.lolapm comes from src/renderer/mock.ts)
import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { rendererAlias, rendererPlugins, rendererRoot, root } from './renderer.vite';

export default defineConfig({
  root: rendererRoot,
  plugins: rendererPlugins(),
  resolve: { alias: rendererAlias },
  server: { port: 5178, strictPort: true, open: false },
  build: { outDir: resolve(root, 'dist-browser'), emptyOutDir: true }
});
