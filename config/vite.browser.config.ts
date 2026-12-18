// Arayüzü Electron olmadan tarayıcıda denemek için: npm run dev:browser
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const root = resolve(__dirname, '..');

export default defineConfig({
  root: resolve(root, 'src/renderer'),
  plugins: [react()],
  resolve: { alias: { '@shared': resolve(root, 'src/shared'), '@renderer': resolve(root, 'src/renderer') } },
  server: { port: 5178, strictPort: true, open: false },
  build: { outDir: resolve(root, 'dist-browser'), emptyOutDir: true }
});
