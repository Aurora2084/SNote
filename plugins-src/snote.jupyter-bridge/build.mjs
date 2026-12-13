import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.SNOTE_PLUGIN_OUT;
if (!outDir) {
  throw new Error('Missing SNOTE_PLUGIN_OUT env var');
}

await fs.copyFile(
  path.join(__dirname, 'README.md'),
  path.join(outDir, 'README.md')
);
console.log('[plugin:snote.jupyter-bridge] Staged manifest and README');
