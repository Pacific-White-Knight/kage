import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served by the Kage server at /tv (desktop Big Picture, browsers). Packaged TV apps (webOS,
// Tizen) will build with their own base and target; see PLAN.md.
export default defineConfig({
  base: '/tv/',
  plugins: [react()],
  build: {
    // Old TV browsers (webOS 5 is Chromium 68) come with the packaged builds; the desktop and
    // browsers are recent.
    target: 'es2020',
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:18470', changeOrigin: true },
      '/assets': { target: 'http://127.0.0.1:18470', changeOrigin: true },
    },
  },
});
