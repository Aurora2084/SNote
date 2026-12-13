import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const outDir = process.env.SNOTE_PLUGIN_OUT;
if (!outDir) {
  throw new Error('Missing SNOTE_PLUGIN_OUT env var');
}

const serverSrc = path.join(repoRoot, 'tools', 'cif_viewer_server.py');
const sampleSrc = path.join(repoRoot, 'tools', 'sample_Si.cif');
const serverDest = path.join(outDir, 'cif_viewer_server.py');

await fs.copyFile(serverSrc, serverDest);
await fs.copyFile(sampleSrc, path.join(outDir, 'sample_Si.cif'));
await fs.copyFile(
  path.join(__dirname, 'README.md'),
  path.join(outDir, 'README.md')
);

execFileSync('python', ['-m', 'py_compile', serverDest], { stdio: 'inherit' });
console.log('[plugin:snote.cif-viewer] Verified Python syntax and staged assets');
