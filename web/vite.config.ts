import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:18470',
        changeOrigin: true,
      },
      // The desktop app's Big Picture mode loads <this server>/tv/: the backend serves kage-tv's
      // build there (npm run build -w kage-tv; npm run dev -w kage-tv on :5174 for live editing).
      '/tv': {
        target: 'http://127.0.0.1:18470',
        changeOrigin: true,
      },
    },
  },
});
