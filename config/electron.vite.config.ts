import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { resolve } from 'node:path';
import { rendererAlias, rendererInput, rendererPlugins, root } from './renderer.vite';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
    build: { rollupOptions: { input: resolve(root, 'src/main/index.ts') } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
    build: { rollupOptions: { input: resolve(root, 'src/preload/index.ts') } }
  },
  renderer: {
    plugins: rendererPlugins(),
    resolve: { alias: rendererAlias },
    build: { rollupOptions: { input: rendererInput } }
  }
});
