import { defineConfig } from 'vite';

const LICENSE_BANNER =
  '/*! MechLab (mech-particle-lab) | Copyright (c) 2026 zxy041013 | https://github.com/zxy041013/mech-particle-lab | AGPL-3.0-or-later */';

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        banner: LICENSE_BANNER,
      },
    },
  },
});
