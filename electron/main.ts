import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AppSettings,
  LlmRefactorRequest,
  LocalServicePreset,
  PdfAnnotation,
  SketchDocument,
} from '../shared/types';
import { getBaseNameNoExt, normalizeRelPath } from '../shared/wikilink';
import { AnnotationService } from './annotationService';
import {
  buildDefaultImageName,
  saveImageToVault,
  testPicgoServer,
  uploadImageViaPicgo,
} from './imageService';
import {
  ensurePortableLayoutSync,
  resolvePortableRagPath,
  type PortablePaths,
} from './portable';
import { PluginManager } from './pluginManager';
import { RagService } from './ragService';
import { RefactorService } from './refactorService';
import { probeLoopbackUrl, ServiceManager } from './serviceManager';
import { SettingsService } from './settingsService';
import { SketchService } from './sketchService';
import { TypstService } from './typstService';
import { VaultService } from './vaultService';

let mainWindow: BrowserWindow | null = null;
let settingsService: SettingsService;
const vaultService = new VaultService();
const typstService = new TypstService();
const annotationService = new AnnotationService();
const sketchService = new SketchService();
const ragService = new RagService();
const refactorService = new RefactorService(ragService);
const serviceManager = new ServiceManager();
const authorizedExternalPdfs = new Set<string>();

function resolvePortableDefaults(): {
  defaultNotesDir?: string;
  defaultHsnipsFile?: string;
} {
  const noteCandidates = [
    path.join(process.resourcesPath || '', 'defaults', 'note'),
    path.resolve(__dirname, '../sample-vault'),
    path.resolve(process.cwd(), 'sample-vault'),
  ];
  const hsnipsCandidates = [
    path.join(process.resourcesPath || '', 'defaults', 'typst.hsnips'),
    path.resolve(__dirname, '../snippets/typst.hsnips'),
    path.resolve(process.cwd(), 'snippets/typst.hsnips'),
  ];
  return {
    defaultNotesDir: noteCandidates.find((p) => p && fsSync.existsSync(p)),
    defaultHsnipsFile: hsnipsCandidates.find((p) => p && fsSync.existsSync(p)),
  };
}

const portableRoot = app.isPackaged
  ? path.dirname(process.execPath)
  : process.env.SNOTE_PORTABLE_ROOT?.trim() || null;

const portableDefaults = portableRoot ? resolvePortableDefaults() : undefined;
const portablePaths: PortablePaths | null = portableRoot
  ? ensurePortableLayoutSync(portableRoot, portableDefaults)
  : null;

function resolvePluginDirs(): { pluginsDir: string; catalogDir: string } {
  if (portablePaths) {
    return {
      pluginsDir: portablePaths.pluginsDir,
      catalogDir: portablePaths.extensionsCatalogDir,
    };
  }
  const projectRoot = path.resolve(__dirname, '..');
  const devCatalogCandidates = [
    path.join(projectRoot, 'dist-plugins'),
    path.resolve(process.cwd(), 'dist-plugins'),
  ];
  const catalogDir =
    devCatalogCandidates.find((p) => fsSync.existsSync(p)) ??
    devCatalogCandidates[0];
  return {
    pluginsDir: path.join(projectRoot, '.snote-dev-plugins'),
    catalogDir,
  };
}

const resolvedPluginDirs = resolvePluginDirs();
const pluginManager = new PluginManager(
  resolvedPluginDirs.pluginsDir,
  resolvedPluginDirs.catalogDir,
  serviceManager
);

if (portablePaths) {
  app.setPath('appData', portablePaths.dataDir);
  app.setPath('userData', portablePaths.userDataDir);
  try {
    app.setPath('sessionData', portablePaths.sessionDataDir);
  } catch {
    // ignore if sessionData cannot be changed on this runtime
  }
  app.setPath('temp', portablePaths.tempDir);
  app.setPath('logs', portablePaths.logsDir);
  app.setPath('crashDumps', portablePaths.crashDumpsDir);
  app.commandLine.appendSwitch('disk-cache-dir', portablePaths.cacheDir);
  app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
  process.env.TEMP = portablePaths.tempDir;
  process.env.TMP = portablePaths.tempDir;

  typstService.configure({
    tempBaseDir: portablePaths.tempDir,
    packageCacheDir: portablePaths.typstCacheDir,
  });
  ragService.setStorePathResolver((vp) =>
    resolvePortableRagPath(portablePaths, vp)
  );
  annotationService.setBaseDirOverride(portablePaths.annotationsDir);
}

function resolveTypstBinary(configuredPath?: string): string {
  const trimmed = configuredPath?.trim();
  if (trimmed && trimmed !== 'typst') {
    return trimmed;
  }
  if (portablePaths && fsSync.existsSync(portablePaths.bundledTypstExe)) {
    return portablePaths.bundledTypstExe;
  }
  return 'typst';
}

let ragSyncTimer: NodeJS.Timeout | null = null;
function scheduleRagSync(delayMs = 450): void {
  if (ragSyncTimer) clearTimeout(ragSyncTimer);
  ragSyncTimer = setTimeout(() => {
    void (async () => {
      try {
        const vaultPath = vaultService.getVaultPath();
        if (!vaultPath) return;
        const settings = await settingsService.load();
        await ragService.syncFromVault(
          vaultPath,
          vaultService.getIndex(),
          vaultService.getRawContentsMap(),
          settings
        );
      } catch {
        // ignore background rag sync errors
      }
    })();
  }, delayMs);
}

function resolveDefaultVaultPath(): string {
  if (portablePaths) {
    ensurePortableLayoutSync(portablePaths.root, portableDefaults);
    return portablePaths.noteDir;
  }
  // In dev builds, sample-vault sits at project root or resources
  const candidates = [
    path.resolve(__dirname, '../sample-vault'),
    path.resolve(process.resourcesPath || '', 'sample-vault'),
    path.resolve(process.cwd(), 'sample-vault'),
  ];
  for (const cand of candidates) {
    if (fsSync.existsSync(cand)) {
      return cand;
    }
  }
  return candidates[0];
}

function resolveHsnipsSource(customPath?: string): {
  filePath: string;
  isBundled: boolean;
} {
  if (customPath && customPath.trim()) {
    const resolved = path.resolve(customPath.trim());
    if (fsSync.existsSync(resolved)) {
      return { filePath: resolved, isBundled: false };
    }
  }

  if (portablePaths) {
    ensurePortableLayoutSync(portablePaths.root, portableDefaults);
    return { filePath: portablePaths.hsnipsFile, isBundled: true };
  }

  const userLearnPath = 'D:\\learn\\hsnips\\typst.hsnips';
  if (fsSync.existsSync(userLearnPath)) {
    return { filePath: userLearnPath, isBundled: false };
  }

  const bundledCandidates = [
    path.resolve(__dirname, '../snippets/typst.hsnips'),
    path.resolve(process.resourcesPath || '', 'snippets/typst.hsnips'),
    path.resolve(process.cwd(), 'snippets/typst.hsnips'),
  ];
  for (const cand of bundledCandidates) {
    if (fsSync.existsSync(cand)) {
      return { filePath: cand, isBundled: true };
    }
  }

  return { filePath: bundledCandidates[0], isBundled: true };
}

function applyWindowThemeOverlay(theme: 'dark' | 'light'): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const isDark = theme === 'dark';
  const bgColor = isDark ? '#0f131a' : '#f6f7f9';
  const symbolColor = isDark ? '#e2e8f0' : '#0f172a';
  try {
    mainWindow.setBackgroundColor(bgColor);
    if (typeof mainWindow.setTitleBarOverlay === 'function') {
      mainWindow.setTitleBarOverlay({
        color: bgColor,
        symbolColor,
        height: 44,
      });
    }
  } catch {
    // ignore on platforms without titleBarOverlay support
  }
}

function resolveToolsDir(): string {
  const candidates = [
    portablePaths ? path.join(portablePaths.root, 'tools') : '',
    path.resolve(__dirname, '../tools'),
    path.resolve(process.resourcesPath || '', '..', 'tools'),
    path.resolve(process.cwd(), 'tools'),
  ].filter(Boolean);
  for (const cand of candidates) {
    if (fsSync.existsSync(cand)) {
      return cand;
    }
  }
  return candidates[0];
}

function resolveWindowIconPath(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../build/icon.ico'),
    path.resolve(__dirname, '../build/icon.png'),
    path.join(process.resourcesPath || '', 'app', 'build', 'icon.ico'),
    path.join(process.resourcesPath || '', 'app', 'build', 'icon.png'),
    path.resolve(process.cwd(), 'build', 'icon.ico'),
  ];
  for (const cand of candidates) {
    if (cand && fsSync.existsSync(cand)) {
      return cand;
    }
  }
  return undefined;
}

function createWindow(theme: 'dark' | 'light'): void {
  const isDark = theme === 'dark';
  const bgColor = isDark ? '#0f131a' : '#f6f7f9';
  const windowIcon = resolveWindowIconPath();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: bgColor,
    title: 'SNote — Typst Research Studio',
    ...(windowIcon ? { icon: windowIcon } : {}),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: bgColor,
      symbolColor: isDark ? '#e2e8f0' : '#0f172a',
      height: 44,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  vaultService.setOnChangedCallback((index) => {
    scheduleRagSync(500);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vault:changed', index);
    }
  });

  ipcMain.handle('settings:get', async () => {
    return settingsService.load();
  });

  ipcMain.handle(
    'settings:update',
    async (_event, partial: Partial<AppSettings>) => {
      const updated = await settingsService.update(partial);
      if (partial.theme) {
        applyWindowThemeOverlay(updated.theme);
      }
      return updated;
    }
  );

  ipcMain.handle('vault:selectFolder', async () => {
    const targetWindow = mainWindow ?? undefined;
    const res = await dialog.showOpenDialog(targetWindow!, {
      properties: ['openDirectory', 'createDirectory'],
      title: '选择 Typst 笔记库 (Vault) 目录',
    });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  });

  ipcMain.handle('vault:open', async (_event, requestedPath?: string) => {
    const settings = await settingsService.load();
    let targetPath = requestedPath;

    if (!targetPath) {
      if (settings.lastVault && fsSync.existsSync(settings.lastVault)) {
        targetPath = settings.lastVault;
      } else {
        targetPath = resolveDefaultVaultPath();
      }
    }

    const index = await vaultService.openVault(targetPath);
    const isDefaultPortableNote =
      portablePaths &&
      path.resolve(index.vaultPath).toLowerCase() ===
        path.resolve(portablePaths.noteDir).toLowerCase();
    await settingsService.update({
      lastVault: isDefaultPortableNote ? null : index.vaultPath,
    });
    scheduleRagSync(50);
    return index;
  });

  ipcMain.handle('vault:getIndex', async () => {
    return vaultService.getIndex();
  });

  ipcMain.handle('vault:refresh', async () => {
    const idx = await vaultService.rescan();
    scheduleRagSync(200);
    return idx;
  });

  ipcMain.handle('note:read', async (_event, relPath: string) => {
    return vaultService.readNote(relPath);
  });

  ipcMain.handle(
    'note:write',
    async (_event, relPath: string, content: string) => {
      const idx = await vaultService.writeNote(relPath, content);
      scheduleRagSync(500);
      return idx;
    }
  );

  ipcMain.handle(
    'note:create',
    async (_event, relPath: string, initialContent?: string) => {
      const res = await vaultService.createNote(relPath, initialContent);
      scheduleRagSync(300);
      return res;
    }
  );

  ipcMain.handle('folder:create', async (_event, relPath: string) => {
    return vaultService.createFolder(relPath);
  });

  ipcMain.handle(
    'note:rename',
    async (
      _event,
      oldRelPath: string,
      newRelPath: string,
      autoUpdateLinks?: boolean
    ) => {
      const settings = await settingsService.load();
      const shouldUpdate = autoUpdateLinks ?? settings.autoUpdateLinks;
      const res = await vaultService.renameNote(oldRelPath, newRelPath, shouldUpdate);
      scheduleRagSync(300);
      return res;
    }
  );

  ipcMain.handle('entry:delete', async (_event, relPath: string) => {
    const idx = await vaultService.deleteEntry(relPath);
    scheduleRagSync(300);
    return idx;
  });

  ipcMain.handle('note:duplicate', async (_event, relPath: string) => {
    const res = await vaultService.duplicateNote(relPath);
    scheduleRagSync(300);
    return res;
  });

  ipcMain.handle('entry:reveal', async (_event, relPath: string) => {
    const abs = vaultService.getAbsPath(relPath);
    shell.showItemInFolder(abs);
  });

  ipcMain.handle(
    'links:unlinkedMentions',
    async (_event, targetRelPath: string) => {
      return vaultService.getUnlinkedMentions(targetRelPath);
    }
  );

  ipcMain.handle(
    'links:linkMention',
    async (
      _event,
      sourceRelPath: string,
      start: number,
      end: number,
      matchedText: string,
      targetLink: string
    ) => {
      const res = await vaultService.linkUnlinkedMention(
        sourceRelPath,
        start,
        end,
        matchedText,
        targetLink
      );
      if (res.changed) scheduleRagSync(300);
      return res;
    }
  );

  ipcMain.handle('vault:search', async (_event, query: string) => {
    return vaultService.searchVault(query);
  });

  ipcMain.handle('typst:check', async (_event, typstPath?: string) => {
    const settings = await settingsService.load();
    return typstService.checkTypst(
      resolveTypstBinary(typstPath ?? settings.typstPath)
    );
  });

  ipcMain.handle(
    'typst:compilePreview',
    async (
      _event,
      params: {
        content: string;
        relPath: string;
        previewMode: 'note' | 'paper';
        theme: 'dark' | 'light';
        requestId: number;
      }
    ) => {
      const settings = await settingsService.load();
      return typstService.compilePreview({
        ...params,
        vaultPath: vaultService.getVaultPath(),
        allRelPaths: vaultService.getAllRelPaths(),
        typstPath: resolveTypstBinary(settings.typstPath),
      });
    }
  );

  ipcMain.handle(
    'typst:exportPdf',
    async (_event, params: { content: string; relPath: string }) => {
      const settings = await settingsService.load();
      const baseName = getBaseNameNoExt(params.relPath);
      const saveRes = await dialog.showSaveDialog(mainWindow!, {
        title: '导出 Typst 为 PDF',
        defaultPath: path.join(vaultService.getVaultPath(), `${baseName}.pdf`),
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      });

      if (saveRes.canceled || !saveRes.filePath) {
        return { ok: false, cancelled: true };
      }

      const res = await typstService.exportPdf({
        content: params.content,
        relPath: params.relPath,
        vaultPath: vaultService.getVaultPath(),
        allRelPaths: vaultService.getAllRelPaths(),
        outputPath: saveRes.filePath,
        typstPath: resolveTypstBinary(settings.typstPath),
      });

      if (res.ok && res.outputPath) {
        authorizedExternalPdfs.add(path.resolve(res.outputPath).toLowerCase());
      }
      return res;
    }
  );

  ipcMain.handle('pdf:selectFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '打开 PDF 文件',
      properties: ['openFile'],
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    const chosen = path.resolve(res.filePaths[0]);
    const vaultRoot = vaultService.getVaultPath();
    if (vaultRoot) {
      const rel = path.relative(path.resolve(vaultRoot), chosen);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return {
          path: normalizeRelPath(rel),
          name: path.basename(chosen),
          isVaultFile: true,
        };
      }
    }
    authorizedExternalPdfs.add(chosen.toLowerCase());
    return {
      path: chosen,
      name: path.basename(chosen),
      isVaultFile: false,
    };
  });

  ipcMain.handle(
    'pdf:readFile',
    async (_event, pdfPath: string, isVaultFile: boolean) => {
      let absPath: string;
      if (isVaultFile) {
        absPath = vaultService.getAbsPath(pdfPath);
      } else {
        absPath = path.resolve(pdfPath);
        if (!authorizedExternalPdfs.has(absPath.toLowerCase())) {
          throw new Error(`Unauthorized external PDF path: ${pdfPath}`);
        }
      }
      const buf = await fs.readFile(absPath);
      return new Uint8Array(buf);
    }
  );

  ipcMain.handle('pdf:getAnnotations', async (_event, pdfKey: string) => {
    return annotationService.getAnnotations(vaultService.getVaultPath(), pdfKey);
  });

  ipcMain.handle(
    'pdf:saveAnnotations',
    async (_event, pdfKey: string, annotations: PdfAnnotation[]) => {
      return annotationService.saveAnnotations(
        vaultService.getVaultPath(),
        pdfKey,
        annotations
      );
    }
  );

  ipcMain.handle('sketch:create', async (_event, relPath?: string) => {
    const created = await sketchService.createSketch(
      vaultService.getVaultPath(),
      relPath
    );
    const index = await vaultService.rescan();
    return { ...created, index };
  });

  ipcMain.handle('sketch:read', async (_event, relPath: string) => {
    return sketchService.readSketch(vaultService.getVaultPath(), relPath);
  });

  ipcMain.handle(
    'sketch:save',
    async (
      _event,
      relPath: string,
      doc: SketchDocument,
      svgContent: string
    ) => {
      const saved = await sketchService.saveSketch(
        vaultService.getVaultPath(),
        relPath,
        doc,
        svgContent
      );
      const index = await vaultService.rescan();
      return { ...saved, index };
    }
  );

  ipcMain.handle('rag:stats', async () => {
    return ragService.getStats(vaultService.getVaultPath());
  });

  ipcMain.handle('rag:rebuild', async () => {
    const settings = await settingsService.load();
    return ragService.syncFromVault(
      vaultService.getVaultPath(),
      vaultService.getIndex(),
      vaultService.getRawContentsMap(),
      settings
    );
  });

  ipcMain.handle(
    'rag:query',
    async (
      _event,
      query: string,
      options?: { topK?: number; includeLinkedNeighbors?: boolean }
    ) => {
      const settings = await settingsService.load();
      return ragService.query(
        vaultService.getVaultPath(),
        query,
        options,
        settings
      );
    }
  );

  ipcMain.handle(
    'rag:ask',
    async (
      _event,
      question: string,
      options?: { topK?: number; includeLinkedNeighbors?: boolean }
    ) => {
      const settings = await settingsService.load();
      return ragService.ask(
        vaultService.getVaultPath(),
        question,
        options,
        settings
      );
    }
  );

  ipcMain.handle('snippets:load', async (_event, customPath?: string) => {
    const settings = await settingsService.load();
    const targetPath = customPath !== undefined ? customPath : settings.hsnipsPath;
    const resolved = resolveHsnipsSource(targetPath);
    try {
      const content = await fs.readFile(resolved.filePath, 'utf-8');
      return {
        sourcePath: resolved.filePath,
        content,
        isBundled: resolved.isBundled,
      };
    } catch {
      return {
        sourcePath: resolved.filePath,
        content: '',
        isBundled: resolved.isBundled,
      };
    }
  });

  ipcMain.handle('snippets:selectFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 HyperSnips (.hsnips) 片段文件',
      properties: ['openFile'],
      filters: [
        { name: 'HyperSnips File', extensions: ['hsnips'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  });

  ipcMain.handle(
    'llm:refactorNote',
    async (_event, request: LlmRefactorRequest) => {
      const settings = await settingsService.load();
      return refactorService.refactorNote({
        vaultPath: vaultService.getVaultPath(),
        index: vaultService.getIndex(),
        rawContents: vaultService.getRawContentsMap(),
        request,
        settings,
      });
    }
  );

  ipcMain.handle('service:probe', async (_event, url: string) => {
    return probeLoopbackUrl(url);
  });

  ipcMain.handle(
    'service:start',
    async (_event, preset: LocalServicePreset) => {
      const pluginId = preset.id.startsWith('plugin:')
        ? preset.id.slice('plugin:'.length)
        : undefined;
      if (pluginId) {
        await pluginManager.syncCatalogUpdates();
      }
      const pluginDir = pluginId
        ? path.join(pluginManager.getPluginsDir(), pluginId)
        : undefined;
      return serviceManager.startService(preset, {
        vaultPath: vaultService.getVaultPath() || resolveDefaultVaultPath(),
        appRoot: portablePaths ? portablePaths.root : path.resolve(__dirname, '..'),
        toolsDir: resolveToolsDir(),
        pluginDir,
      });
    }
  );

  ipcMain.handle('service:stop', async (_event, id: string) => {
    return serviceManager.stopService(id);
  });

  ipcMain.handle(
    'service:status',
    async (_event, id: string, overrideUrl?: string) => {
      return serviceManager.getStatus(id, overrideUrl);
    }
  );

  ipcMain.handle(
    'service:saveCapture',
    async (_event, filename: string, pngBase64: string) => {
      return serviceManager.saveCapturedAsset(
        vaultService.getVaultPath(),
        filename,
        pngBase64
      );
    }
  );

  ipcMain.handle('plugin:list', async () => {
    const settings = await settingsService.load();
    return pluginManager.listPlugins(settings.disabledPluginIds);
  });

  ipcMain.handle('plugin:installCatalog', async (_event, pluginId: string) => {
    const settings = await settingsService.load();
    const nextDisabled = settings.disabledPluginIds.filter((id) => id !== pluginId);
    if (nextDisabled.length !== settings.disabledPluginIds.length) {
      await settingsService.update({ disabledPluginIds: nextDisabled });
    }
    return pluginManager.installFromCatalog(pluginId, nextDisabled);
  });

  ipcMain.handle('plugin:installFromDisk', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 SNote 插件安装包 (.snote-plugin.zip) 或插件文件夹',
      properties: ['openFile'],
      filters: [
        { name: 'SNote Plugin Package', extensions: ['zip'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    const settings = await settingsService.load();
    return pluginManager.installFromPath(
      res.filePaths[0],
      settings.disabledPluginIds
    );
  });

  ipcMain.handle(
    'plugin:setEnabled',
    async (_event, pluginId: string, enabled: boolean) => {
      const settings = await settingsService.load();
      const set = new Set(settings.disabledPluginIds);
      if (enabled) {
        set.delete(pluginId);
      } else {
        set.add(pluginId);
        await serviceManager.stopService(`plugin:${pluginId}`);
      }
      const nextDisabled = Array.from(set);
      await settingsService.update({ disabledPluginIds: nextDisabled });
      const list = await pluginManager.listPlugins(nextDisabled);
      const found = list.installed.find((p) => p.manifest.id === pluginId);
      if (!found) {
        throw new Error(`Plugin not installed: ${pluginId}`);
      }
      return found;
    }
  );

  ipcMain.handle('plugin:uninstall', async (_event, pluginId: string) => {
    const settings = await settingsService.load();
    const nextDisabled = settings.disabledPluginIds.filter((id) => id !== pluginId);
    if (nextDisabled.length !== settings.disabledPluginIds.length) {
      await settingsService.update({ disabledPluginIds: nextDisabled });
    }
    await pluginManager.uninstallPlugin(pluginId);
  });

  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        await shell.openExternal(url);
      }
    } catch {
      // ignore invalid URLs
    }
  });

  ipcMain.handle('clipboard:readImage', async () => {
    const img = clipboard.readImage();
    if (img.isEmpty()) {
      return null;
    }
    const pngBuffer = img.toPNG();
    const { width, height } = img.getSize();
    return {
      dataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
      mimeType: 'image/png',
      width,
      height,
      byteLength: pngBuffer.byteLength,
      suggestedName: buildDefaultImageName('png'),
    };
  });

  ipcMain.handle(
    'image:saveLocal',
    async (
      _event,
      params: { dataUrl: string; filename: string; targetDir?: string }
    ) => {
      const settings = await settingsService.load();
      return saveImageToVault(vaultService.getVaultPath(), {
        dataUrl: params.dataUrl,
        filename: params.filename,
        targetDir: params.targetDir ?? settings.imageLocalDir,
      });
    }
  );

  ipcMain.handle(
    'image:uploadPicgo',
    async (
      _event,
      params: { dataUrl: string; filename: string; serverUrl?: string }
    ) => {
      const settings = await settingsService.load();
      return uploadImageViaPicgo({
        dataUrl: params.dataUrl,
        filename: params.filename,
        serverUrl: params.serverUrl ?? settings.picgoServerUrl,
        vaultPath: vaultService.getVaultPath() || undefined,
        tempBaseDir: portablePaths?.tempDir,
      });
    }
  );

  ipcMain.handle('image:testPicgo', async (_event, serverUrl?: string) => {
    const settings = await settingsService.load();
    return testPicgoServer(serverUrl ?? settings.picgoServerUrl);
  });
}

app.whenReady().then(async () => {
  settingsService = new SettingsService(
    portablePaths ? portablePaths.dataDir : app.getPath('userData')
  );
  const initialSettings = await settingsService.load();
  registerIpcHandlers();
  createWindow(initialSettings.theme);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void settingsService.load().then((s) => createWindow(s.theme));
    }
  });
});

app.on('before-quit', () => {
  serviceManager.disposeAllSync();
});

app.on('will-quit', () => {
  serviceManager.disposeAllSync();
});

app.on('window-all-closed', () => {
  vaultService.dispose();
  serviceManager.disposeAllSync();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
