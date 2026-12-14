import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const electronDistDir = path.join(rootDir, 'node_modules', 'electron', 'dist');
const releaseRoot = path.join(rootDir, 'release', 'SNote');

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function findTypstBinary() {
  try {
    const stdout = execFileSync('where.exe', ['typst'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines[0] ?? null;
  } catch {
    return null;
  }
}

async function findRceditExe() {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  const preferred = path.join(
    localAppData,
    'electron-builder',
    'Cache',
    'winCodeSign',
    'winCodeSign-2.6.0',
    'rcedit-x64.exe'
  );
  if (await exists(preferred)) return preferred;

  const cacheRoot = path.join(localAppData, 'electron-builder', 'Cache', 'winCodeSign');
  if (!(await exists(cacheRoot))) return null;

  const entries = await fs.readdir(cacheRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(cacheRoot, entry.name, 'rcedit-x64.exe');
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

async function packagePortable() {
  if (!(await exists(electronDistDir))) {
    throw new Error(`Electron runtime not found at ${electronDistDir}`);
  }
  if (!(await exists(path.join(rootDir, 'dist', 'index.html')))) {
    throw new Error('Renderer build missing (dist/index.html). Run `npm run build` first.');
  }
  if (!(await exists(path.join(rootDir, 'dist-electron', 'main.js')))) {
    throw new Error('Electron main build missing (dist-electron/main.js). Run `npm run build` first.');
  }

  console.log('[package-portable] Cleaning release/SNote...');
  await fs.rm(releaseRoot, { recursive: true, force: true });
  await fs.mkdir(releaseRoot, { recursive: true });

  console.log('[package-portable] Copying Electron runtime...');
  await fs.cp(electronDistDir, releaseRoot, { recursive: true });

  const electronLicense = path.join(releaseRoot, 'LICENSE');
  const electronLicenseDest = path.join(releaseRoot, 'LICENSE.electron.txt');
  if (await exists(electronLicense)) {
    await fs.rename(electronLicense, electronLicenseDest);
  }
  const projectLicense = path.join(rootDir, 'LICENSE');
  if (await exists(projectLicense)) {
    await fs.copyFile(projectLicense, path.join(releaseRoot, 'LICENSE'));
  }

  const oldExe = path.join(releaseRoot, 'electron.exe');
  const newExe = path.join(releaseRoot, 'SNote.exe');
  if (await exists(oldExe)) {
    await fs.rename(oldExe, newExe);
  }

  const defaultAppAsar = path.join(releaseRoot, 'resources', 'default_app.asar');
  await fs.rm(defaultAppAsar, { force: true });

  const appDir = path.join(releaseRoot, 'resources', 'app');
  await fs.mkdir(appDir, { recursive: true });

  const rootPkg = JSON.parse(
    await fs.readFile(path.join(rootDir, 'package.json'), 'utf-8')
  );
  const minimalPkg = {
    name: rootPkg.name || 'snote',
    productName: 'SNote',
    version: rootPkg.version || '0.1.0',
    description: rootPkg.description || '',
    license: rootPkg.license || 'GPL-3.0-only',
    main: 'dist-electron/main.js',
  };
  await fs.writeFile(
    path.join(appDir, 'package.json'),
    JSON.stringify(minimalPkg, null, 2),
    'utf-8'
  );

  await fs.cp(path.join(rootDir, 'dist'), path.join(appDir, 'dist'), {
    recursive: true,
  });
  await fs.cp(
    path.join(rootDir, 'dist-electron'),
    path.join(appDir, 'dist-electron'),
    { recursive: true }
  );

  // Copy app icon assets into resources/app/build/ for BrowserWindow runtime icon
  const srcBuildDir = path.join(rootDir, 'build');
  const destBuildDir = path.join(appDir, 'build');
  const iconIcoSrc = path.join(srcBuildDir, 'icon.ico');
  const iconPngSrc = path.join(srcBuildDir, 'icon.png');
  if ((await exists(iconIcoSrc)) || (await exists(iconPngSrc))) {
    await fs.mkdir(destBuildDir, { recursive: true });
    if (await exists(iconIcoSrc)) {
      await fs.copyFile(iconIcoSrc, path.join(destBuildDir, 'icon.ico'));
    }
    if (await exists(iconPngSrc)) {
      await fs.copyFile(iconPngSrc, path.join(destBuildDir, 'icon.png'));
    }
  }

  // Stamp SNote.exe with icon and Windows PE version metadata via cached rcedit-x64.exe
  const version = rootPkg.version || '0.1.0';
  if ((await exists(newExe)) && (await exists(iconIcoSrc))) {
    const rceditExe = await findRceditExe();
    if (rceditExe) {
      execFileSync(
        rceditExe,
        [
          newExe,
          '--set-icon',
          iconIcoSrc,
          '--set-version-string',
          'ProductName',
          'SNote',
          '--set-version-string',
          'FileDescription',
          'SNote — Typst Research Studio',
          '--set-version-string',
          'CompanyName',
          'SNote',
          '--set-version-string',
          'OriginalFilename',
          'SNote.exe',
          '--set-version-string',
          'InternalName',
          'SNote',
          '--set-file-version',
          version,
          '--set-product-version',
          version,
        ],
        { stdio: 'inherit' }
      );
      console.log(`[package-portable] Embedded icon and PE metadata into ${newExe}`);
    } else {
      console.warn('[package-portable] Warning: rcedit-x64.exe not found; SNote.exe retains default Electron icon.');
    }
  }

  // Copy defaults into resources/defaults so SNote can self-heal if note/ or hsnips/ are deleted
  const defaultsDir = path.join(releaseRoot, 'resources', 'defaults');
  const sampleVaultDir = path.join(rootDir, 'sample-vault');
  const defaultHsnipsSrc = path.join(rootDir, 'snippets', 'typst.hsnips');
  await fs.mkdir(defaultsDir, { recursive: true });
  const shouldCopyVaultEntry = (srcPath) => {
    const base = path.basename(srcPath);
    return !base.startsWith('.snote-');
  };

  if (await exists(sampleVaultDir)) {
    await fs.cp(sampleVaultDir, path.join(defaultsDir, 'note'), {
      recursive: true,
      filter: shouldCopyVaultEntry,
    });
  }
  if (await exists(defaultHsnipsSrc)) {
    await fs.copyFile(
      defaultHsnipsSrc,
      path.join(defaultsDir, 'typst.hsnips')
    );
  }

  const binDir = path.join(releaseRoot, 'bin');
  const typstBin = findTypstBinary();
  if (typstBin && (await exists(typstBin))) {
    await fs.mkdir(binDir, { recursive: true });
    await fs.copyFile(typstBin, path.join(binDir, 'typst.exe'));
    console.log(`[package-portable] Bundled Typst compiler from ${typstBin}`);
  } else {
    console.warn('[package-portable] Warning: local typst.exe not found on PATH; SNote will rely on system PATH.');
  }

  // Copy built distributable plugin catalog -> release/SNote/extensions/
  // and create empty user plugins/ directory (plugins install on user demand)
  const distPluginsDir = path.join(rootDir, 'dist-plugins');
  const extensionsDestDir = path.join(releaseRoot, 'extensions');
  const pluginsDestDir = path.join(releaseRoot, 'plugins');
  await fs.mkdir(pluginsDestDir, { recursive: true });
  if (await exists(distPluginsDir)) {
    await fs.cp(distPluginsDir, extensionsDestDir, { recursive: true });
    console.log('[package-portable] Bundled plugin catalog into extensions/');
  } else {
    console.warn('[package-portable] Warning: dist-plugins/ not found; run `npm run build:plugins` first.');
  }

  // Create visible top-level portable directories inside release/SNote/
  const noteDir = path.join(releaseRoot, 'note');
  const hsnipsDir = path.join(releaseRoot, 'hsnips');
  const ragDir = path.join(releaseRoot, 'rag');
  const dataDir = path.join(releaseRoot, 'data');

  await fs.mkdir(noteDir, { recursive: true });
  if (await exists(sampleVaultDir)) {
    await fs.cp(sampleVaultDir, noteDir, {
      recursive: true,
      filter: shouldCopyVaultEntry,
    });
  }

  await fs.mkdir(hsnipsDir, { recursive: true });
  if (await exists(defaultHsnipsSrc)) {
    await fs.copyFile(defaultHsnipsSrc, path.join(hsnipsDir, 'typst.hsnips'));
  }

  await fs.mkdir(ragDir, { recursive: true });
  for (const sub of [
    'userData',
    'sessionData',
    'cache',
    'temp',
    'logs',
    'crashDumps',
    'typst-cache',
    'annotations',
  ]) {
    await fs.mkdir(path.join(dataDir, sub), { recursive: true });
  }

  // Build and run seed-portable-rag to pre-populate release/SNote/rag/index.json
  const seedScriptOut = path.join(rootDir, 'dist-electron', 'seed-rag.cjs');
  await build({
    entryPoints: [path.join(rootDir, 'scripts', 'seed-portable-rag.ts')],
    outfile: seedScriptOut,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
  });
  try {
    execFileSync(process.execPath, [seedScriptOut, releaseRoot], {
      stdio: 'inherit',
    });
  } finally {
    await fs.rm(seedScriptOut, { force: true });
  }

  const totalBytes = await computeDirSize(releaseRoot);
  const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
  console.log(`[package-portable] Done! Portable package created at ${releaseRoot} (${totalMb} MB)`);
}

packagePortable().catch((err) => {
  console.error('[package-portable] Failed:', err);
  process.exit(1);
});
