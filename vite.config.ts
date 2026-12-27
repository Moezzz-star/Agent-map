import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = 'http://127.0.0.1:3000';
export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist', emptyOutDir: true },
  // The server only accepts its own origin, so the dev proxy presents it.
  server: { proxy: { '/api': { target: api, changeOrigin: true, headers: { origin: api.replace('127.0.0.1', 'localhost') } } } },
});
