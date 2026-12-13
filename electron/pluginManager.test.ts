import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createZipBuffer, extractZipBuffer } from '../shared/zip';
import { PluginManager, pluginToServicePreset } from './pluginManager';
import { ServiceManager } from './serviceManager';

const cleanupDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe('ZIP utility and VS Code-style PluginManager', () => {
  it('creates and extracts UTF-8 ZIP archives and blocks zip-slip paths', async () => {
    const zipBuf = createZipBuffer([
      { name: 'snote-plugin.json', data: Buffer.from('{"id":"demo"}', 'utf-8') },
      { name: '子目录/测试.txt', data: Buffer.from('hello 晶体', 'utf-8') },
    ]);

    const extractDest = await makeTempDir('snote-zip-ok-');
    const files = await extractZipBuffer(zipBuf, extractDest);
    expect(files).toContain('snote-plugin.json');
    expect(files).toContain('子目录/测试.txt');
    expect(
      await fs.readFile(path.join(extractDest, '子目录', '测试.txt'), 'utf-8')
    ).toBe('hello 晶体');

    const evilZip = createZipBuffer([
      { name: '../evil.txt', data: Buffer.from('bad', 'utf-8') },
    ]);
    await expect(extractZipBuffer(evilZip, extractDest)).rejects.toThrow(/unsafe/i);
  });

  it('installs, resolves preset, toggles, and uninstalls plugins from catalog and folder', async () => {
    const pluginsDir = await makeTempDir('snote-plug-inst-');
    const catalogDir = await makeTempDir('snote-plug-cat-');
    const sourceDir = await makeTempDir('snote-plug-src-');

    const manifest = {
      id: 'snote.test-viewer',
      name: 'Test Crystal Plugin',
      version: '1.2.3',
      publisher: 'SNote Official',
      description: 'Unit test plugin package',
      kind: 'cif' as const,
      defaultUrl: 'http://127.0.0.1:8799',
      startCommand: 'python "${pluginDir}/srv.py" --port 8799',
      fileAssociations: ['.cif'],
    };

    const zipBuf = createZipBuffer([
      {
        name: 'snote-plugin.json',
        data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'),
      },
      { name: 'srv.py', data: Buffer.from('print("hi")\n', 'utf-8') },
    ]);
    const pkgFile = 'snote.test-viewer-1.2.3.snote-plugin.zip';
    await fs.writeFile(path.join(catalogDir, pkgFile), zipBuf);
    const sha256 = createHash('sha256').update(zipBuf).digest('hex');
    await fs.writeFile(
      path.join(catalogDir, 'catalog.json'),
      JSON.stringify([{ ...manifest, packageFile: pkgFile, sha256, sizeBytes: zipBuf.length }]),
      'utf-8'
    );

    const mgr = new PluginManager(pluginsDir, catalogDir, new ServiceManager());
    const initial = await mgr.listPlugins([]);
    expect(initial.installed).toHaveLength(0);
    expect(initial.catalog).toHaveLength(1);

    const installed = await mgr.installFromCatalog('snote.test-viewer', []);
    expect(installed.manifest.id).toBe('snote.test-viewer');
    expect(installed.enabled).toBe(true);
    expect(
      await fs.readFile(path.join(installed.installPath, 'srv.py'), 'utf-8')
    ).toContain('print("hi")');

    const preset = pluginToServicePreset(installed.manifest, installed.installPath);
    expect(preset.id).toBe('plugin:snote.test-viewer');
    expect(preset.command).toContain(installed.installPath);
    expect(preset.command).not.toContain('${pluginDir}');

    // Disabled filter reflects in listPlugins
    const disabledList = await mgr.listPlugins(['snote.test-viewer']);
    expect(disabledList.installed[0].enabled).toBe(false);

    await mgr.uninstallPlugin('snote.test-viewer');
    const afterUninstall = await mgr.listPlugins([]);
    expect(afterUninstall.installed).toHaveLength(0);

    // Install from unpacked local directory
    await fs.writeFile(
      path.join(sourceDir, 'snote-plugin.json'),
      JSON.stringify({ ...manifest, id: 'snote.local-dir' }),
      'utf-8'
    );
    const dirInstalled = await mgr.installFromPath(sourceDir, []);
    expect(dirInstalled.manifest.id).toBe('snote.local-dir');
  });
});
