import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const root = resolve(__dirname, '..');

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
    plugins: [react()],
    resolve: { alias: { '@shared': resolve(root, 'src/shared'), '@renderer': resolve(root, 'src/renderer') } },
    build: { rollupOptions: { input: { index: resolve(root, 'src/renderer/index.html'), overlay: resolve(root, 'src/renderer/overlay.html') } } }
  }
});
