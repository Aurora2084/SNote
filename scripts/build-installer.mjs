import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const sourceDir = path.join(rootDir, 'release', 'SNote');
const iconPath = path.join(rootDir, 'build', 'icon.ico');
const nsiScript = path.join(rootDir, 'scripts', 'installer.nsi');

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function findMakensisExe() {
  try {
    const stdout = execFileSync('where.exe', ['makensis'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const first = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (first && (await exists(first))) return first;
  } catch {
    // ignore and check standard install paths / electron-builder cache
  }

  for (const standardPath of [
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ]) {
    if (await exists(standardPath)) return standardPath;
  }

  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;

  const preferred = path.join(
    localAppData,
    'electron-builder',
    'Cache',
    'nsis',
    'nsis-3.0.4.1',
    'makensis.exe'
  );
  if (await exists(preferred)) return preferred;

  const cacheRoot = path.join(localAppData, 'electron-builder', 'Cache', 'nsis');
  if (!(await exists(cacheRoot))) return null;

  const entries = await fs.readdir(cacheRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(cacheRoot, entry.name, 'makensis.exe');
    if (await exists(candidate)) return candidate;
  }
  return null;
}

async function computeDirSize(dirPath) {
  let total = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await computeDirSize(abs);
    } else if (entry.isFile()) {
      const stat = await fs.stat(abs);
      total += stat.size;
    }
  }
  return total;
}

async function buildInstaller() {
  if (!(await exists(path.join(sourceDir, 'SNote.exe')))) {
    throw new Error(`Missing packaged app at ${sourceDir}\\SNote.exe. Run \`npm run package\` first.`);
  }
  if (!(await exists(iconPath))) {
    throw new Error(`Missing icon at ${iconPath}. Run \`npm run build:icon\` first.`);
  }

  const makensisExe = await findMakensisExe();
  if (!makensisExe) {
    throw new Error('Could not locate makensis.exe on PATH or in electron-builder NSIS cache.');
  }

  const pkg = JSON.parse(
    await fs.readFile(path.join(rootDir, 'package.json'), 'utf-8')
  );
  const version = pkg.version || '0.1.0';
  const outFile = path.join(rootDir, 'release', `SNote-Setup-${version}.exe`);
  const estimatedSizeKb = Math.max(
    1,
    Math.round((await computeDirSize(sourceDir)) / 1024)
  );

  await fs.rm(outFile, { force: true });

  console.log(`[build-installer] Using ${makensisExe}`);
  console.log(`[build-installer] Building ${outFile}...`);

  execFileSync(
    makensisExe,
    [
      '-INPUTCHARSET',
      'UTF8',
      `/DAPP_VERSION=${version}`,
      `/DSOURCE_DIR=${sourceDir}`,
      `/DOUT_FILE=${outFile}`,
      `/DICON_PATH=${iconPath}`,
      `/DESTIMATED_SIZE_KB=${estimatedSizeKb}`,
      nsiScript,
    ],
    { stdio: 'inherit' }
  );

  const stat = await fs.stat(outFile);
  const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
  console.log(`[build-installer] Done! Standard Windows installer created at ${outFile} (${sizeMb} MB)`);
}

buildInstaller().catch((err) => {
  console.error('[build-installer] Failed:', err);
  process.exit(1);
});
