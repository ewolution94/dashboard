import { defineConfig } from 'vite';

// The feedback button's script (widget/feedback.ts) as one classic script, for every app's /_f.js:
// npm run build makes it after the page, into dist/widget/feedback.js.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/widget',
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: 'widget/feedback.ts', formats: ['iife'], name: 'ewoFeedback', fileName: () => 'feedback.js' },
  },
});
