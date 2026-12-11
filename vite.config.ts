import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json';

export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
        app: new URL('./app.html', import.meta.url).pathname,
        guitar: new URL('./guitar/index.html', import.meta.url).pathname,
        bass: new URL('./bass/index.html', import.meta.url).pathname,
      },
    },
  },
  worker: {
    // AudioWorklets load via `audioWorklet.addModule()` as ES modules; using 'es'
    // prevents Vite from rewriting `import.meta.url` to `self.location.href`
    // (which does not exist in AudioWorkletGlobalScope).
    format: 'es',
  },
  optimizeDeps: {
    // Pre-bundle dependencies imported behind React.lazy() routes upfront so
    // first-time navigation to Exercises, Tabs, Tools, Tab Builder, or Rig
    // Builder never triggers mid-session 504 Outdated Optimize Dep failures.
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react-router-dom',
      '@tauri-apps/api/core',
      '@tauri-apps/api/event',
      '@opendaw/nam-wasm',
    ],
  },
});
