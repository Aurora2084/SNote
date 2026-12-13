import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZipBuffer } from './lib/zip.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pluginsSrcDir = path.join(rootDir, 'plugins-src');
const outDistDir = path.join(rootDir, 'dist-plugins');

async function collectFiles(dirPath, prefix = '') {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (entry.name === '__pycache__' || entry.name === 'node_modules') continue;
    const abs = path.join(dirPath, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      result.push(...(await collectFiles(abs, rel)));
    } else if (entry.isFile()) {
      result.push({ name: rel, data: await fs.readFile(abs) });
    }
  }
  return result;
}

async function main() {
  await fs.rm(outDistDir, { recursive: true, force: true });
  await fs.mkdir(outDistDir, { recursive: true });

  const entries = await fs.readdir(pluginsSrcDir, { withFileTypes: true });
  const catalog = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const srcDir = path.join(pluginsSrcDir, entry.name);
    const manifestPath = path.join(srcDir, 'snote-plugin.json');
    try {
      await fs.access(manifestPath);
    } catch {
      continue;
    }

    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf-8'));
    if (!manifest.id || !manifest.name || !manifest.version) {
      throw new Error(`Invalid manifest at ${manifestPath}`);
    }

    const stageDir = await fs.mkdtemp(path.join(os.tmpdir(), `snote-plug-${manifest.id}-`));
    try {
      await fs.writeFile(
        path.join(stageDir, 'snote-plugin.json'),
        JSON.stringify(manifest, null, 2),
        'utf-8'
      );

      if (manifest.buildScript) {
        const scriptPath = path.join(srcDir, manifest.buildScript);
        execFileSync(process.execPath, [scriptPath], {
          cwd: srcDir,
          stdio: 'inherit',
          env: {
            ...process.env,
            SNOTE_PLUGIN_OUT: stageDir,
            SNOTE_REPO_ROOT: rootDir,
          },
        });
      }

      const zipEntries = await collectFiles(stageDir);
      const zipBuffer = createZipBuffer(zipEntries);
      const packageFile = `${manifest.id}-${manifest.version}.snote-plugin.zip`;
      const packagePath = path.join(outDistDir, packageFile);
      await fs.writeFile(packagePath, zipBuffer);

      const sha256 = createHash('sha256').update(zipBuffer).digest('hex');
      catalog.push({
        ...manifest,
        packageFile,
        sha256,
        sizeBytes: zipBuffer.length,
      });
      console.log(
        `[build-plugins] Built ${packageFile} (${(zipBuffer.length / 1024).toFixed(1)} KB)`
      );
    } finally {
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  await fs.writeFile(
    path.join(outDistDir, 'catalog.json'),
    JSON.stringify(catalog, null, 2),
    'utf-8'
  );
  console.log(`[build-plugins] Wrote ${catalog.length} plugins to ${outDistDir}`);
}

main().catch((err) => {
  console.error('[build-plugins] Failed:', err);
  process.exit(1);
});
