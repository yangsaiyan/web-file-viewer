import { cpSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import dts from 'vite-plugin-dts';

// pdf.js resource folders, shipped as dist/{cmaps,standard_fonts,wasm} (licenses included): the pdf renderer
// finds them at ../<dir>/ from the worker in dist/assets/. quickjs is only for PDF scripting, which stays off.
const copyPdfjsResources = {
  name: 'copy-pdfjs-resources',
  apply: 'build' as const,
  writeBundle() {
    const from = 'node_modules/pdfjs-dist/';
    for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
      cpSync(from + dir, `dist/${dir}`, { recursive: true, filter: (f) => !/quickjs/i.test(f) });
    }
    cpSync(from + 'LICENSE', 'dist/cmaps/LICENSE'); // pdfjs-dist's (Apache-2.0); cmaps/ ships none of its own
  },
};

export default defineConfig({
  base: './', // asset URLs resolve relative to the emitting chunk (pdf worker)
  plugins: [dts({ include: ['src'] }), copyPdfjsResources],
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index' },
    sourcemap: true,
    assetsInlineLimit: 0, // keep the pdf.js worker a real file, not a data: URL
  },
  test: { environment: 'happy-dom' },
});
