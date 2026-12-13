import { createHash } from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';

export interface PortablePaths {
  root: string;
  noteDir: string;
  hsnipsDir: string;
  hsnipsFile: string;
  ragDir: string;
  ragFile: string;
  dataDir: string;
  userDataDir: string;
  sessionDataDir: string;
  cacheDir: string;
  tempDir: string;
  logsDir: string;
  crashDumpsDir: string;
  typstCacheDir: string;
  annotationsDir: string;
  pluginsDir: string;
  extensionsCatalogDir: string;
  bundledTypstExe: string;
}

export interface PortableDefaultSources {
  defaultNotesDir?: string;
  defaultHsnipsFile?: string;
}

const FALLBACK_HSNIPS_CONTENT = [
  '# SNote 默认 Typst HyperSnips 片段',
  '# 可自由编辑此文件，或按 "mk " / "//" 触发数学补全',
  '',
  'snippet mk "Inline Math" A',
  '$$1$',
  'endsnippet',
  '',
  'snippet dm "Display Math" A',
  '$ $1 $',
  'endsnippet',
  '',
].join('\n');

export function getPortablePaths(portableRoot: string): PortablePaths {
  const root = path.resolve(portableRoot);
  const dataDir = path.join(root, 'data');
  const hsnipsDir = path.join(root, 'hsnips');
  const ragDir = path.join(root, 'rag');

  return {
    root,
    noteDir: path.join(root, 'note'),
    hsnipsDir,
    hsnipsFile: path.join(hsnipsDir, 'typst.hsnips'),
    ragDir,
    ragFile: path.join(ragDir, 'index.json'),
    dataDir,
    userDataDir: path.join(dataDir, 'userData'),
    sessionDataDir: path.join(dataDir, 'sessionData'),
    cacheDir: path.join(dataDir, 'cache'),
    tempDir: path.join(dataDir, 'temp'),
    logsDir: path.join(dataDir, 'logs'),
    crashDumpsDir: path.join(dataDir, 'crashDumps'),
    typstCacheDir: path.join(dataDir, 'typst-cache'),
    annotationsDir: path.join(dataDir, 'annotations'),
    pluginsDir: path.join(root, 'plugins'),
    extensionsCatalogDir: path.join(root, 'extensions'),
    bundledTypstExe: path.join(root, 'bin', 'typst.exe'),
  };
}

/**
 * Ensures the portable runtime layout exists inside `portableRoot` and seeds
 * missing `note/`, `hsnips/typst.hsnips`, and `rag/index.json` without ever
 * overwriting user-modified files.
 */
export function ensurePortableLayoutSync(
  portableRoot: string,
  defaults?: PortableDefaultSources
): PortablePaths {
  const paths = getPortablePaths(portableRoot);

  const requiredDirs = [
    paths.dataDir,
    paths.userDataDir,
    paths.sessionDataDir,
    paths.cacheDir,
    paths.tempDir,
    paths.logsDir,
    paths.crashDumpsDir,
    paths.typstCacheDir,
    paths.annotationsDir,
    paths.pluginsDir,
    paths.hsnipsDir,
    paths.ragDir,
  ];

  for (const dir of requiredDirs) {
    fsSync.mkdirSync(dir, { recursive: true });
  }

  if (!fsSync.existsSync(paths.noteDir)) {
    fsSync.mkdirSync(paths.noteDir, { recursive: true });
    if (defaults?.defaultNotesDir && fsSync.existsSync(defaults.defaultNotesDir)) {
      fsSync.cpSync(defaults.defaultNotesDir, paths.noteDir, {
        recursive: true,
        force: false,
      });
    }
  }

  if (!fsSync.existsSync(paths.hsnipsFile)) {
    if (
      defaults?.defaultHsnipsFile &&
      fsSync.existsSync(defaults.defaultHsnipsFile)
    ) {
      fsSync.copyFileSync(defaults.defaultHsnipsFile, paths.hsnipsFile);
    } else {
      fsSync.writeFileSync(paths.hsnipsFile, FALLBACK_HSNIPS_CONTENT, 'utf-8');
    }
  }

  if (!fsSync.existsSync(paths.ragFile)) {
    const initialRagIndex = {
      version: 1,
      updatedAt: Date.now(),
      embeddingMode: 'local',
      noteCount: 0,
      linkEdgeCount: 0,
      idf: {},
      chunks: [],
    };
    fsSync.writeFileSync(
      paths.ragFile,
      JSON.stringify(initialRagIndex, null, 2),
      'utf-8'
    );
  }

  return paths;
}

export function resolvePortableRagPath(
  paths: PortablePaths,
  vaultPath: string
): string {
  const resolvedVault = path.resolve(vaultPath).toLowerCase();
  const resolvedDefaultNote = path.resolve(paths.noteDir).toLowerCase();
  if (resolvedVault === resolvedDefaultNote) {
    return paths.ragFile;
  }
  const hash = createHash('sha256')
    .update(resolvedVault)
    .digest('hex')
    .slice(0, 12);
  return path.join(paths.ragDir, `vault-${hash}.json`);
}
