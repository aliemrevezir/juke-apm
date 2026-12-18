// Arayüzü Electron olmadan tarayıcıda denemek için: npx vite -c vite.browser.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  plugins: [react()],
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared'), '@renderer': resolve(__dirname, 'src/renderer') } },
  server: { port: 5178, strictPort: true, open: false },
  build: { outDir: resolve(__dirname, 'dist-browser'), emptyOutDir: true }
});
