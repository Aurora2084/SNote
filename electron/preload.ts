import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  LlmRefactorRequest,
  LocalServicePreset,
  PdfAnnotation,
  SketchDocument,
  SnoteAPI,
  VaultIndex,
} from '../shared/types';

const api: SnoteAPI = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke('settings:update', partial),

  selectVaultFolder: () => ipcRenderer.invoke('vault:selectFolder'),
  openVault: (vaultPath?: string) => ipcRenderer.invoke('vault:open', vaultPath),
  getVaultIndex: () => ipcRenderer.invoke('vault:getIndex'),
  refreshVault: () => ipcRenderer.invoke('vault:refresh'),

  readNote: (relPath: string) => ipcRenderer.invoke('note:read', relPath),
  writeNote: (relPath: string, content: string) =>
    ipcRenderer.invoke('note:write', relPath, content),
  createNote: (relPath: string, initialContent?: string) =>
    ipcRenderer.invoke('note:create', relPath, initialContent),
  createFolder: (relPath: string) => ipcRenderer.invoke('folder:create', relPath),
  renameNote: (oldRelPath: string, newRelPath: string, autoUpdateLinks?: boolean) =>
    ipcRenderer.invoke('note:rename', oldRelPath, newRelPath, autoUpdateLinks),
  deleteEntry: (relPath: string) => ipcRenderer.invoke('entry:delete', relPath),
  duplicateNote: (relPath: string) => ipcRenderer.invoke('note:duplicate', relPath),
  revealInExplorer: (relPath: string) => ipcRenderer.invoke('entry:reveal', relPath),

  getUnlinkedMentions: (targetRelPath: string) =>
    ipcRenderer.invoke('links:unlinkedMentions', targetRelPath),
  linkUnlinkedMention: (
    sourceRelPath: string,
    start: number,
    end: number,
    matchedText: string,
    targetLink: string
  ) =>
    ipcRenderer.invoke(
      'links:linkMention',
      sourceRelPath,
      start,
      end,
      matchedText,
      targetLink
    ),
  searchVault: (query: string) => ipcRenderer.invoke('vault:search', query),

  checkTypst: (typstPath?: string) => ipcRenderer.invoke('typst:check', typstPath),
  compilePreview: (params) => ipcRenderer.invoke('typst:compilePreview', params),
  exportPdf: (params) => ipcRenderer.invoke('typst:exportPdf', params),

  selectPdfFile: () => ipcRenderer.invoke('pdf:selectFile'),
  readPdfFile: (pdfPath: string, isVaultFile: boolean) =>
    ipcRenderer.invoke('pdf:readFile', pdfPath, isVaultFile),
  getPdfAnnotations: (pdfKey: string) =>
    ipcRenderer.invoke('pdf:getAnnotations', pdfKey),
  savePdfAnnotations: (pdfKey: string, annotations: PdfAnnotation[]) =>
    ipcRenderer.invoke('pdf:saveAnnotations', pdfKey, annotations),

  createSketch: (relPath?: string) => ipcRenderer.invoke('sketch:create', relPath),
  readSketch: (relPath: string) => ipcRenderer.invoke('sketch:read', relPath),
  saveSketch: (relPath: string, doc: SketchDocument, svgContent: string) =>
    ipcRenderer.invoke('sketch:save', relPath, doc, svgContent),

  getRagStats: () => ipcRenderer.invoke('rag:stats'),
  rebuildRagIndex: () => ipcRenderer.invoke('rag:rebuild'),
  queryRag: (query: string, options) =>
    ipcRenderer.invoke('rag:query', query, options),
  askRag: (question: string, options) =>
    ipcRenderer.invoke('rag:ask', question, options),

  loadHsnips: (customPath?: string) =>
    ipcRenderer.invoke('snippets:load', customPath),
  selectHsnipsFile: () => ipcRenderer.invoke('snippets:selectFile'),

  refactorNoteWithLlm: (params: LlmRefactorRequest) =>
    ipcRenderer.invoke('llm:refactorNote', params),

  probeLocalService: (url: string) => ipcRenderer.invoke('service:probe', url),
  startLocalService: (preset: LocalServicePreset) =>
    ipcRenderer.invoke('service:start', preset),
  stopLocalService: (id: string) => ipcRenderer.invoke('service:stop', id),
  getLocalServiceStatus: (id: string, url?: string) =>
    ipcRenderer.invoke('service:status', id, url),
  saveServiceCapture: (filename: string, pngBase64: string) =>
    ipcRenderer.invoke('service:saveCapture', filename, pngBase64),

  listPlugins: () => ipcRenderer.invoke('plugin:list'),
  installPluginFromCatalog: (pluginId: string) =>
    ipcRenderer.invoke('plugin:installCatalog', pluginId),
  installPluginFromDisk: () => ipcRenderer.invoke('plugin:installFromDisk'),
  setPluginEnabled: (pluginId: string, enabled: boolean) =>
    ipcRenderer.invoke('plugin:setEnabled', pluginId, enabled),
  uninstallPlugin: (pluginId: string) =>
    ipcRenderer.invoke('plugin:uninstall', pluginId),

  openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),
  readClipboardImage: () => ipcRenderer.invoke('clipboard:readImage'),
  savePastedImageLocal: (params) => ipcRenderer.invoke('image:saveLocal', params),
  uploadImageToPicgo: (params) => ipcRenderer.invoke('image:uploadPicgo', params),
  testPicgoServer: (serverUrl?: string) =>
    ipcRenderer.invoke('image:testPicgo', serverUrl),
  onVaultChanged: (callback: (index: VaultIndex) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, index: VaultIndex) => {
      callback(index);
    };
    ipcRenderer.on('vault:changed', listener);
    return () => {
      ipcRenderer.removeListener('vault:changed', listener);
    };
  },
};

contextBridge.exposeInMainWorld('snoteAPI', api);
