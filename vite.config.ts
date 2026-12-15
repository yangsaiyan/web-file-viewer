import { defineConfig } from 'vitest/config';
import dts from 'vite-plugin-dts';

export default defineConfig({
  base: './', // asset URLs resolve relative to the emitting chunk (pdf worker)
  plugins: [dts({ include: ['src'] })],
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index' },
    sourcemap: true,
    assetsInlineLimit: 0, // keep the pdf.js worker a real file, not a data: URL
  },
  test: { environment: 'happy-dom' },
});
