import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // GitHub Pages serves the app from https://<user>.github.io/scorewright/.
  // Every other host (local dev, Freebuff Sites) serves it from the root.
  base: process.env.GITHUB_ACTIONS ? '/scorewright/' : '/',
  plugins: [react()],
  worker: {
    format: 'es',
  },
  server: {
    host: '0.0.0.0',
    port: 3001,
  },
  build: {
    target: 'es2022',
  },
});
