import { defineConfig } from 'vite';

// Dev-only demo; the library build uses the root vite.config.ts and never touches demo/.
export default defineConfig({ root: import.meta.dirname, server: { fs: { allow: ['..'] } } });
