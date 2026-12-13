import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ensurePortableLayoutSync,
  resolvePortableRagPath,
} from './portable';
import { RagService } from './ragService';
import { TypstService } from './typstService';
import { VaultService } from './vaultService';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe('Portable layout and isolation', () => {
  it('auto-creates note, hsnips, rag, and data inside root without overwriting user files', async () => {
    const portableRoot = await makeTempDir('snote-portable-');
    const defaultsDir = await makeTempDir('snote-defaults-');
    const defaultNotesDir = path.join(defaultsDir, 'note');
    await fs.mkdir(defaultNotesDir, { recursive: true });
    await fs.writeFile(path.join(defaultNotesDir, '欢迎.typ'), '= 欢迎\n[[目标]]', 'utf-8');
    const defaultHsnips = path.join(defaultsDir, 'typst.hsnips');
    await fs.writeFile(defaultHsnips, 'snippet mk "Math" A\n$$1$\nendsnippet\n', 'utf-8');

    const paths = ensurePortableLayoutSync(portableRoot, {
      defaultNotesDir,
      defaultHsnipsFile: defaultHsnips,
    });

    const noteContent = await fs.readFile(path.join(paths.noteDir, '欢迎.typ'), 'utf-8');
    expect(noteContent).toContain('= 欢迎');

    const hsnipsContent = await fs.readFile(paths.hsnipsFile, 'utf-8');
    expect(hsnipsContent).toContain('snippet mk');

    const ragRaw = await fs.readFile(paths.ragFile, 'utf-8');
    const ragJson = JSON.parse(ragRaw) as { version: number; chunks: unknown[] };
    expect(ragJson.version).toBe(1);
    expect(Array.isArray(ragJson.chunks)).toBe(true);

    // User modifies files; re-running ensurePortableLayoutSync must preserve user edits
    await fs.writeFile(path.join(paths.noteDir, '欢迎.typ'), '= 我的笔记', 'utf-8');
    await fs.writeFile(paths.hsnipsFile, '# user customized\n', 'utf-8');
    await fs.writeFile(paths.ragFile, '{"version":1,"chunks":[{"id":"keep"}]}', 'utf-8');

    ensurePortableLayoutSync(portableRoot, {
      defaultNotesDir,
      defaultHsnipsFile: defaultHsnips,
    });

    expect(await fs.readFile(path.join(paths.noteDir, '欢迎.typ'), 'utf-8')).toBe('= 我的笔记');
    expect(await fs.readFile(paths.hsnipsFile, 'utf-8')).toBe('# user customized\n');
    expect(await fs.readFile(paths.ragFile, 'utf-8')).toContain('"keep"');
  });

  it('stores RAG index inside portable rag directory instead of inside vault', async () => {
    const portableRoot = await makeTempDir('snote-portable-rag-');
    const externalVault = await makeTempDir('snote-external-vault-');
    const paths = ensurePortableLayoutSync(portableRoot);

    await fs.writeFile(path.join(paths.noteDir, 'A.typ'), '= A\n参考 [[B]]。', 'utf-8');
    await fs.writeFile(path.join(paths.noteDir, 'B.typ'), '= B\n线性代数基础。', 'utf-8');
    await fs.writeFile(path.join(externalVault, 'Ext.typ'), '= Ext\n外部测试。', 'utf-8');

    const ragService = new RagService();
    ragService.setStorePathResolver((vp) => resolvePortableRagPath(paths, vp));

    const vaultSvc = new VaultService();
    try {
      const idx = await vaultSvc.openVault(paths.noteDir);
      const stats = await ragService.syncFromVault(
        paths.noteDir,
        idx,
        vaultSvc.getRawContentsMap()
      );
      expect(path.resolve(stats.storePath)).toBe(path.resolve(paths.ragFile));
      expect(stats.noteCount).toBe(2);
      expect(stats.chunkCount).toBeGreaterThanOrEqual(2);

      // Default note dir must not have an extra .snote-rag subfolder
      await expect(fs.access(path.join(paths.noteDir, '.snote-rag'))).rejects.toThrow();

      // External vault also stores its RAG index inside portableRoot/rag/
      const extIdx = await vaultSvc.openVault(externalVault);
      const extStats = await ragService.syncFromVault(
        externalVault,
        extIdx,
        vaultSvc.getRawContentsMap()
      );
      expect(path.dirname(path.resolve(extStats.storePath))).toBe(
        path.resolve(paths.ragDir)
      );
      await expect(fs.access(path.join(externalVault, '.snote-rag'))).rejects.toThrow();
    } finally {
      vaultSvc.dispose();
    }
  });

  it('redirects Typst temp preview directory to configured tempBaseDir and cleans up', async () => {
    const portableRoot = await makeTempDir('snote-portable-typst-');
    const paths = ensurePortableLayoutSync(portableRoot);
    await fs.writeFile(path.join(paths.noteDir, 'Test.typ'), '= Portable Test\n$E = m c^2$', 'utf-8');

    const service = new TypstService();
    service.configure({
      tempBaseDir: paths.tempDir,
      packageCacheDir: paths.typstCacheDir,
    });

    const check = await service.checkTypst();
    if (!check.available) {
      return;
    }

    const res = await service.compilePreview({
      content: '= Portable Test\n$E = m c^2$',
      relPath: 'Test.typ',
      vaultPath: paths.noteDir,
      allRelPaths: ['Test.typ'],
      previewMode: 'note',
      theme: 'light',
      requestId: 1,
    });

    expect(res.ok).toBe(true);
    expect(res.pages.length).toBeGreaterThan(0);

    // Temp files inside paths.tempDir must be cleaned up after compilePreview
    const leftover = await fs.readdir(paths.tempDir);
    expect(leftover.filter((name) => name.startsWith('snote-svg-'))).toEqual([]);
  });
});
