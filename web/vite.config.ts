import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const RESULT_FILES = ['advice.json', 'report.json', 'runs.json'] as const;
const RESULTS_DIR = resolve(__dirname, '../results');

/**
 * Serves ../results/{advice,report,runs}.json verbatim in dev and copies them
 * unchanged into dist/data/ at build time.
 */
function resultsDataPlugin(): Plugin {
  let outDir = 'dist';
  let isBuild = false;

  return {
    name: 'prism-results-data',
    configResolved(config) {
      outDir = config.build.outDir;
      isBuild = config.command === 'build' && config.mode !== 'test';
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        for (const name of RESULT_FILES) {
          if (cleanUrl === `/data/${name}`) {
            const filePath = resolve(RESULTS_DIR, name);
            if (existsSync(filePath)) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(readFileSync(filePath));
              return;
            }
          }
        }
        next();
      });
    },
    closeBundle() {
      if (!isBuild) return;
      const targetDir = resolve(__dirname, outDir, 'data');
      mkdirSync(targetDir, { recursive: true });
      for (const name of RESULT_FILES) {
        const src = resolve(RESULTS_DIR, name);
        if (existsSync(src)) {
          copyFileSync(src, resolve(targetDir, name));
        }
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), resultsDataPlugin()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
  },
});
