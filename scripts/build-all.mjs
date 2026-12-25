import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZipBuffer } from './lib/zip.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const args = new Set(process.argv.slice(2));
const skipTests = args.has('--skip-tests');
const skipInstaller = args.has('--skip-installer');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function runStep(label, cmd, cmdArgs) {
  console.log(`\n=== ${label} ===`);
  execFileSync(cmd, cmdArgs, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

async function collectFiles(dirPath, prefix = '') {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const list = [];
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      list.push(...(await collectFiles(abs, rel)));
    } else if (entry.isFile()) {
      list.push({ name: rel, data: await fs.readFile(abs) });
    }
  }
  return list;
}

async function main() {
  if (!skipTests) {
    runStep('1a. Python CIF Plugin Unit Tests', 'python', [
      '-m',
      'unittest',
      'discover',
      '-s',
      'tools',
      '-p',
      'test_*.py',
      '-v',
    ]);
    runStep('1b. Python Vocab Trainer Plugin Unit Tests', 'python', [
      '-m',
      'unittest',
      'discover',
      '-s',
      'plugins-src/snote.vocab-trainer',
      '-p',
      'test_*.py',
      '-v',
    ]);
    runStep('2. Vitest Unit & Integration Tests', npmCmd, ['test']);
  }

  runStep('3. Build Distributable Plugins (.snote-plugin.zip)', npmCmd, [
    'run',
    'build:plugins',
  ]);
  runStep('4. Typecheck, Electron & Renderer Build', npmCmd, ['run', 'build']);
  runStep('5. Package Portable Single-Folder App', 'node', [
    'scripts/package-portable.mjs',
  ]);

  const pkg = JSON.parse(
    await fs.readFile(path.join(rootDir, 'package.json'), 'utf-8')
  );
  const version = pkg.version || '0.1.0';
  const portableDir = path.join(rootDir, 'release', 'SNote');
  const portableZip = path.join(
    rootDir,
    'release',
    `SNote-Portable-${version}-win64.zip`
  );
  console.log(`\n=== 6. Archive Portable Zip -> ${portableZip} ===`);
  const entries = await collectFiles(portableDir, 'SNote');
  const zipBuf = createZipBuffer(entries);
  await fs.writeFile(portableZip, zipBuf);
  console.log(
    `[build-all] Created ${portableZip} (${(zipBuf.length / (1024 * 1024)).toFixed(1)} MB)`
  );

  if (!skipInstaller) {
    runStep('7. Build Windows NSIS Setup Installer', 'node', [
      'scripts/build-installer.mjs',
    ]);
  }

  console.log('\n[build-all] All distribution artifacts ready under release/ and dist-plugins/!');
}

main().catch((err) => {
  console.error('[build-all] Failed:', err);
  process.exit(1);
});
