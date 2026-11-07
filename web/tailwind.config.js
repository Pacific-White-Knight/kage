import path from 'path';
import { fileURLToPath } from 'url';

const webDir = path.dirname(fileURLToPath(import.meta.url));
const fromWeb = (glob) => path.join(webDir, glob).replaceAll('\\', '/');

/** @type {import('tailwindcss').Config} */
export default {
  content: [fromWeb('index.html'), fromWeb('src/**/*.{js,ts,jsx,tsx}')],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Geist', 'system-ui', 'sans-serif'],
        display: ['"Bricolage Grotesque"', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        bg: '#0B0B0D',
        surface: {
          1: '#141417',
          2: '#1C1C21',
          3: '#26262D',
        },
        line: '#2E2E36',
        ink: {
          950: '#0B0B0D',
          900: '#0B0B0D',
          800: '#141417',
          700: '#1C1C21',
        },
        text: {
          1: '#F2F0EB',
          2: '#A8A6A0',
          3: '#85837D',
        },
        accent: {
          DEFAULT: '#E8BC5A',
          hover: '#F2D07F',
          on: '#1A1200',
        },
        gold: {
          400: '#E8BC5A',
          500: '#F2D07F',
        },
        success: '#3DD68C',
        danger: '#FF6369',
      },
      maxWidth: {
        page: '1440px',
      },
      boxShadow: {
        poster: '0 24px 60px rgba(0,0,0,0.5)',
      },
    },
  },
  plugins: [],
};
