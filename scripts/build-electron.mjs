import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function ensurePdfJsAssets() {
  const assetPairs = [
    [
      path.join(rootDir, 'node_modules', 'pdfjs-dist', 'cmaps'),
      path.join(rootDir, 'public', 'pdfjs', 'cmaps'),
    ],
    [
      path.join(rootDir, 'node_modules', 'pdfjs-dist', 'standard_fonts'),
      path.join(rootDir, 'public', 'pdfjs', 'standard_fonts'),
    ],
  ];

  for (const [src, dest] of assetPairs) {
    try {
      await fs.access(dest);
    } catch {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.cp(src, dest, { recursive: true });
      console.log(`[build-electron] Copied PDF.js assets to ${path.relative(rootDir, dest)}`);
    }
  }
}

await ensurePdfJsAssets();

const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
};

await Promise.all([
  build({
    ...sharedOptions,
    entryPoints: [path.join(rootDir, 'electron', 'main.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'main.js'),
  }),
  build({
    ...sharedOptions,
    entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'preload.js'),
  }),
]);

console.log('[build-electron] Built dist-electron/main.js and dist-electron/preload.js');
