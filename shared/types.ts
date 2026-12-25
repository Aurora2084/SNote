export interface WikilinkMatch {
  raw: string;
  target: string;
  heading: string | null;
  alias: string | null;
  displayText: string;
  start: number;
  end: number;
  line: number;
  col: number;
  context: string;
}

export interface ResolvedWikilink extends WikilinkMatch {
  resolvedRelPath: string | null;
}

export interface HeadingItem {
  level: number;
  text: string;
  line: number;
}

export interface NoteRecord {
  relPath: string;
  id: string;
  name: string;
  title: string;
  mtime: number;
  headings: HeadingItem[];
  outgoingLinks: ResolvedWikilink[];
}

export interface BacklinkOccurrence {
  sourceRelPath: string;
  sourceName: string;
  sourceTitle: string;
  line: number;
  col: number;
  context: string;
  raw: string;
}

export interface UnlinkedMention {
  sourceRelPath: string;
  sourceName: string;
  sourceTitle: string;
  line: number;
  col: number;
  start: number;
  end: number;
  matchedText: string;
  context: string;
}

export interface FileTreeNode {
  type: 'file' | 'folder';
  fileKind?: 'note' | 'pdf' | 'sketch' | 'cif' | 'ipynb';
  name: string;
  relPath: string;
  children?: FileTreeNode[];
  noteId?: string;
}

export type SketchTool =
  | 'pen'
  | 'highlighter'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'eraser';

export interface SketchPoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface SketchElement {
  id: string;
  tool: Exclude<SketchTool, 'eraser'>;
  color: string;
  strokeWidth: number;
  opacity: number;
  points: SketchPoint[];
  text?: string;
}

export interface SketchDocument {
  version: 1;
  width: number;
  height: number;
  background: 'transparent' | 'grid' | 'dots' | 'white' | 'dark';
  elements: SketchElement[];
  updatedAt: number;
}

export interface RagChunk {
  id: string;
  noteRelPath: string;
  noteName: string;
  noteTitle: string;
  heading: string;
  startLine: number;
  endLine: number;
  text: string;
  outgoingLinks: string[];
  incomingLinks: string[];
  contentHash: string;
  vector: number[];
  embeddingSource: 'local' | 'api';
}

export interface RagStats {
  noteCount: number;
  chunkCount: number;
  linkEdgeCount: number;
  embeddingMode: 'local' | 'api';
  storePath: string;
  updatedAt: number | null;
}

export interface RagSearchHit {
  chunk: Omit<RagChunk, 'vector'>;
  score: number;
  lexicalScore: number;
  vectorScore: number;
  graphBoost: number;
  viaLinkedFrom: string | null;
}

export interface RagQueryResult {
  hits: RagSearchHit[];
  stats: RagStats;
  durationMs: number;
}

export interface RagAskResult {
  answer: string;
  mode: 'llm' | 'local';
  hits: RagSearchHit[];
  promptContext: string;
}

export type AnnotationColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple';

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfAnnotation {
  id: string;
  page: number;
  kind: 'highlight' | 'area' | 'note';
  color: AnnotationColor;
  rects: PdfRect[];
  selectedText: string;
  comment: string;
  createdAt: number;
  updatedAt: number;
}

export interface SelectedPdfInfo {
  path: string;
  name: string;
  isVaultFile: boolean;
}

export interface GraphNode {
  id: string;
  label: string;
  relPath: string | null;
  resolved: boolean;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface VaultIndex {
  vaultPath: string;
  vaultName: string;
  tree: FileTreeNode[];
  notes: Record<string, NoteRecord>;
  backlinks: Record<string, BacklinkOccurrence[]>;
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
}

export interface TypstDiagnostic {
  severity: 'error' | 'warning';
  file: string;
  line: number;
  col: number;
  message: string;
}

export interface CompilePreviewResult {
  ok: boolean;
  pages: string[];
  diagnostics: TypstDiagnostic[];
  durationMs: number;
  cancelled?: boolean;
}

export interface TypstCheckResult {
  available: boolean;
  version: string | null;
  error?: string;
}

export type LocalServiceKind = 'cif' | 'jupyter' | 'custom';

export interface LocalServicePreset {
  id: string;
  name: string;
  url: string;
  command: string;
  cwd?: string;
  kind: LocalServiceKind;
  description?: string;
}

export interface LocalServiceStatus {
  id: string;
  reachable: boolean;
  runningBySnote: boolean;
  pid?: number;
  url: string;
  detectedUrl?: string;
  statusCode?: number;
  error?: string;
  logs: string[];
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  publisher: string;
  description: string;
  kind: LocalServiceKind;
  defaultUrl: string;
  startCommand: string;
  fileAssociations: string[];
  buildScript?: string;
}

export interface CatalogPluginEntry extends PluginManifest {
  packageFile: string;
  sha256: string;
  sizeBytes: number;
}

export interface InstalledPluginInfo {
  manifest: PluginManifest;
  installPath: string;
  enabled: boolean;
  running: boolean;
  reachable: boolean;
}

export interface PluginListResponse {
  installed: InstalledPluginInfo[];
  catalog: CatalogPluginEntry[];
  pluginsDir: string;
}

export type ImagePasteMode = 'ask' | 'local' | 'picgo';

export interface ClipboardImageData {
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
  suggestedName: string;
}

export interface SaveImageLocalResult {
  relPath: string;
  absPath: string;
}

export interface UploadImagePicgoResult {
  ok: boolean;
  url?: string;
  cachedRelPath?: string;
  error?: string;
}

export interface TestPicgoResult {
  reachable: boolean;
  message: string;
}

export interface AppSettings {
  lastVault: string | null;
  recentVaults: string[];
  typstPath: string;
  theme: 'dark' | 'light';
  previewMode: 'note' | 'paper';
  editorFontSize: number;
  autoUpdateLinks: boolean;
  snippetsEnabled: boolean;
  hsnipsPath: string;
  ragApiBaseUrl: string;
  ragApiKey: string;
  ragEmbeddingModel: string;
  ragChatModel: string;
  servicePresets: LocalServicePreset[];
  disabledPluginIds: string[];
  imagePasteMode: ImagePasteMode;
  imageLocalDir: string;
  picgoServerUrl: string;
}

export interface HsnipsLoadResult {
  sourcePath: string;
  content: string;
  isBundled: boolean;
}

export type RefactorMode = 'link-only' | 'full-refactor';

export interface RefactorLinkSuggestion {
  id: string;
  phrase: string;
  targetName: string;
  targetRelPath: string;
  replacement: string;
  line: number;
  reason: string;
  applied: boolean;
}

export interface LlmRefactorRequest {
  relPath: string;
  content: string;
  mode: RefactorMode;
  customInstruction?: string;
}

export interface LlmRefactorResult {
  ok: boolean;
  mode: RefactorMode;
  model: string;
  ragChunksUsed: number;
  summary: string;
  originalContent: string;
  refactoredContent: string;
  suggestions: RefactorLinkSuggestion[];
  error?: string;
  missingApiKey?: boolean;
}

export interface SearchMatch {
  line: number;
  col: number;
  text: string;
}

export interface SearchResult {
  relPath: string;
  name: string;
  title: string;
  matches: SearchMatch[];
}

export interface RenameNoteResult {
  newRelPath: string;
  updatedFiles: string[];
}

export interface ExportPdfResult {
  ok: boolean;
  outputPath?: string;
  cancelled?: boolean;
  error?: string;
}

export interface SnoteAPI {
  getSettings(): Promise<AppSettings>;
  updateSettings(partial: Partial<AppSettings>): Promise<AppSettings>;

  selectVaultFolder(): Promise<string | null>;
  openVault(vaultPath?: string): Promise<VaultIndex>;
  getVaultIndex(): Promise<VaultIndex>;
  refreshVault(): Promise<VaultIndex>;

  readNote(relPath: string): Promise<string>;
  writeNote(relPath: string, content: string): Promise<VaultIndex>;
  createNote(
    relPath: string,
    initialContent?: string
  ): Promise<{ relPath: string; index: VaultIndex }>;
  createFolder(relPath: string): Promise<VaultIndex>;
  renameNote(
    oldRelPath: string,
    newRelPath: string,
    autoUpdateLinks?: boolean
  ): Promise<{ result: RenameNoteResult; index: VaultIndex }>;
  deleteEntry(relPath: string): Promise<VaultIndex>;
  duplicateNote(relPath: string): Promise<{ relPath: string; index: VaultIndex }>;
  revealInExplorer(relPath: string): Promise<void>;

  getUnlinkedMentions(targetRelPath: string): Promise<UnlinkedMention[]>;
  linkUnlinkedMention(
    sourceRelPath: string,
    start: number,
    end: number,
    matchedText: string,
    targetLink: string
  ): Promise<{ changed: boolean; index: VaultIndex }>;
  searchVault(query: string): Promise<SearchResult[]>;

  checkTypst(typstPath?: string): Promise<TypstCheckResult>;
  compilePreview(params: {
    content: string;
    relPath: string;
    previewMode: 'note' | 'paper';
    theme: 'dark' | 'light';
    requestId: number;
  }): Promise<CompilePreviewResult>;
  exportPdf(params: { content: string; relPath: string }): Promise<ExportPdfResult>;

  selectPdfFile(): Promise<SelectedPdfInfo | null>;
  readPdfFile(pdfPath: string, isVaultFile: boolean): Promise<Uint8Array>;
  getPdfAnnotations(pdfKey: string): Promise<PdfAnnotation[]>;
  savePdfAnnotations(pdfKey: string, annotations: PdfAnnotation[]): Promise<void>;

  createSketch(
    relPath?: string
  ): Promise<{ relPath: string; svgRelPath: string; index: VaultIndex }>;
  readSketch(relPath: string): Promise<SketchDocument>;
  saveSketch(
    relPath: string,
    doc: SketchDocument,
    svgContent: string
  ): Promise<{ relPath: string; svgRelPath: string; index: VaultIndex }>;

  getRagStats(): Promise<RagStats>;
  rebuildRagIndex(): Promise<RagStats>;
  queryRag(
    query: string,
    options?: { topK?: number; includeLinkedNeighbors?: boolean }
  ): Promise<RagQueryResult>;
  askRag(
    question: string,
    options?: { topK?: number; includeLinkedNeighbors?: boolean }
  ): Promise<RagAskResult>;

  loadHsnips(customPath?: string): Promise<HsnipsLoadResult>;
  selectHsnipsFile(): Promise<string | null>;

  refactorNoteWithLlm(params: LlmRefactorRequest): Promise<LlmRefactorResult>;

  probeLocalService(
    url: string
  ): Promise<{ reachable: boolean; statusCode?: number; error?: string }>;
  startLocalService(preset: LocalServicePreset): Promise<LocalServiceStatus>;
  stopLocalService(id: string): Promise<LocalServiceStatus>;
  getLocalServiceStatus(
    id: string,
    url?: string
  ): Promise<LocalServiceStatus>;
  saveServiceCapture(
    filename: string,
    pngBase64: string
  ): Promise<{ relPath: string }>;

  listPlugins(): Promise<PluginListResponse>;
  installPluginFromCatalog(pluginId: string): Promise<InstalledPluginInfo>;
  installPluginFromDisk(): Promise<InstalledPluginInfo | null>;
  setPluginEnabled(
    pluginId: string,
    enabled: boolean
  ): Promise<InstalledPluginInfo>;
  uninstallPlugin(pluginId: string): Promise<void>;

  openExternal(url: string): Promise<void>;
  readClipboardImage(): Promise<ClipboardImageData | null>;
  savePastedImageLocal(params: {
    dataUrl: string;
    filename: string;
    targetDir?: string;
  }): Promise<SaveImageLocalResult>;
  uploadImageToPicgo(params: {
    dataUrl: string;
    filename: string;
    serverUrl?: string;
  }): Promise<UploadImagePicgoResult>;
  testPicgoServer(serverUrl?: string): Promise<TestPicgoResult>;
  onVaultChanged(callback: (index: VaultIndex) => void): () => void;
}
