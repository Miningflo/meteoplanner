import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Stamp the service worker with the build time so every deploy gets its own cache (old ones are deleted on activate). */
function stampServiceWorker(): Plugin {
  return {
    name: 'stamp-sw',
    apply: 'build',
    closeBundle() {
      const f = join('dist', 'sw.js');
      if (existsSync(f)) writeFileSync(f, readFileSync(f, 'utf8').replace(/__BUILD__/g, String(Date.now())));
    },
  };
}

// base './' so the static build works from any GitHub Pages sub-path.
export default defineConfig({
  base: './',
  plugins: [stampServiceWorker()],
  build: { target: 'es2022', sourcemap: true },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
