import { resolve } from 'path';
import react from '@vitejs/plugin-react';
import autoprefixer from 'autoprefixer';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import tailwindcss from 'tailwindcss';

const webRoot = resolve(__dirname, '../web');
const packing = Boolean(process.env.ELECTRON_PACK);

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      lib: { entry: resolve(__dirname, 'src/main/index.ts') },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      lib: { entry: resolve(__dirname, 'src/preload/index.ts') },
    },
  },
  ...(packing ? {} : {
    renderer: {
      root: webRoot,
      publicDir: resolve(webRoot, 'public'),
      plugins: [react()],
      css: {
        postcss: {
          plugins: [
            tailwindcss({ config: resolve(webRoot, 'tailwind.config.js') }),
            autoprefixer(),
          ],
        },
      },
      server: {
        host: '127.0.0.1',
        port: 5174,
        strictPort: true,
        proxy: {
          '/api': {
            target: 'http://127.0.0.1:18470',
            changeOrigin: true,
          },
        },
      },
    },
  }),
});
