import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.SNOTE_PLUGIN_OUT;
if (!outDir) {
  throw new Error('Missing SNOTE_PLUGIN_OUT env var');
}

const serverDest = path.join(outDir, 'vocab_server.py');
await fs.copyFile(path.join(__dirname, 'vocab_server.py'), serverDest);
await fs.copyFile(path.join(__dirname, 'builtin_dict.json'), path.join(outDir, 'builtin_dict.json'));
await fs.copyFile(path.join(__dirname, 'README.md'), path.join(outDir, 'README.md'));
await fs.cp(path.join(__dirname, 'static'), path.join(outDir, 'static'), { recursive: true });

execFileSync('python', ['-m', 'py_compile', serverDest], { stdio: 'inherit' });
console.log('[plugin:snote.vocab-trainer] Verified Python syntax and staged assets');
