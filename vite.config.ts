import { readFileSync } from 'node:fs';
import { defineConfig, transformWithOxc } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

function resolveHtmlInput(relativePath: string): string {
  return decodeURIComponent(new URL(relativePath, import.meta.url).pathname).replace(
    /^\/([A-Za-z]:\/)/,
    '$1',
  );
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'inline-appearance',
      // The app and landing pages must agree on the palette before first paint.
      async transformIndexHtml(html) {
        const file = resolveHtmlInput('./src/state/appearance.ts');
        const { code } = await transformWithOxc(readFileSync(file, 'utf8'), file);
        return html.replace('<!-- appearance -->', () => `<script>${code}</script>`);
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    rollupOptions: {
      // Keep the stable React runtime cacheable across curriculum and locale updates.
      output: {
        codeSplitting: {
          groups: [{ name: 'react-runtime', test: /[/\\]node_modules[/\\](?:react|react-dom|scheduler)[/\\]/ }],
        },
      },
      input: {
        main: resolveHtmlInput('./index.html'),
        app: resolveHtmlInput('./app.html'),
        guitar: resolveHtmlInput('./guitar/index.html'),
        bass: resolveHtmlInput('./bass/index.html'),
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
      'abcjs/src/api/abc_tunebook_svg.js',
      'abcjs/src/write/creation/glyphs.js',
      '@tauri-apps/api/core',
      '@tauri-apps/api/event',
      '@opendaw/nam-wasm',
    ],
  },
});
