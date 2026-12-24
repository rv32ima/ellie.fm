import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import { localLastFmPlugin } from './scripts/dev-lastfm.mjs';

export default defineConfig({
  plugins: [preact(), tailwindcss(), localLastFmPlugin()],
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        pay_transparency: 'pay_transparency.html',
      },
    },
  },
});
