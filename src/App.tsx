import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderTree, Search } from 'lucide-react';
import type {
  AppSettings,
  GraphNode,
  RagStats,
  TypstCheckResult,
  TypstDiagnostic,
  UnlinkedMention,
  VaultIndex,
} from '../shared/types';
import { parseHsnipsFile, type ParsedHsnips } from '../shared/hsnips';
import {
  getBaseNameNoExt,
  normalizeRelPath,
  resolveWikilinkTarget,
} from '../shared/wikilink';
import { FileExplorer } from './components/FileExplorer';
import { GraphView } from './components/GraphView';
import { PdfViewer } from './components/PdfViewer';
import { PromptModal } from './components/PromptModal';
import { QuickSwitcher } from './components/QuickSwitcher';
import { RefactorModal } from './components/RefactorModal';
import { RightSidebar, type RightTab } from './components/RightSidebar';
import { SearchPane } from './components/SearchPane';
import { SettingsModal } from './components/SettingsModal';
import { SketchEditor } from './components/SketchEditor';
import { StatusBar } from './components/StatusBar';
import { TabBar, type WorkspaceTab } from './components/TabBar';
import { TypstPreview } from './components/TypstPreview';
import {
  TypstEditor,
  type InsertTextRequest,
  type JumpTarget,
} from './editor/TypstEditor';

const DEFAULT_SETTINGS: AppSettings = {
  lastVault: null,
  recentVaults: [],
  typstPath: 'typst',
  theme: 'light',
  previewMode: 'note',
  editorFontSize: 15,
  autoUpdateLinks: true,
  snippetsEnabled: true,
  hsnipsPath: '',
  ragApiBaseUrl: 'https://api.deepseek.com/v1',
  ragApiKey: '',
  ragEmbeddingModel: '',
  ragChatModel: 'deepseek-flash',
};

interface ToastItem {
  id: number;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface PromptState {
  kind: 'note' | 'folder';
  parentFolder?: string;
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [vaultIndex, setVaultIndex] = useState<VaultIndex | null>(null);
  const [typstStatus, setTypstStatus] = useState<TypstCheckResult | null>(null);
  const [ragStats, setRagStats] = useState<RagStats | null>(null);
  const [parsedHsnips, setParsedHsnips] = useState<ParsedHsnips | null>(null);
  const [hsnipsSourceInfo, setHsnipsSourceInfo] = useState<{
    path: string;
    isBundled: boolean;
  } | null>(null);

  // Layout state
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<'files' | 'search'>('files');
  const [leftWidth, setLeftWidth] = useState(250);
  const [rightWidth, setRightWidth] = useState(290);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [viewMode, setViewMode] = useState<'edit' | 'split' | 'preview'>('split');

  // Tabs & navigation history
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  // Document buffers
  const [noteBuffers, setNoteBuffers] = useState<Record<string, string>>({});
  const [dirtyPaths, setDirtyPaths] = useState<Record<string, boolean>>({});
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null);
  const jumpSeqRef = useRef(0);
  const [insertRequest, setInsertRequest] = useState<InsertTextRequest | null>(null);
  const insertSeqRef = useRef(0);
  const [lastActiveNoteRelPath, setLastActiveNoteRelPath] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>('backlinks');
  const [ragExternalQuery, setRagExternalQuery] = useState<{
    text: string;
    seq: number;
  } | null>(null);
  const ragQuerySeqRef = useRef(0);

  // Typst preview state
  const [previewPages, setPreviewPages] = useState<string[]>([]);
  const [diagnostics, setDiagnostics] = useState<TypstDiagnostic[]>([]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [compileDuration, setCompileDuration] = useState(0);
  const compileReqIdRef = useRef(0);

  // Unlinked mentions
  const [unlinkedMentions, setUnlinkedMentions] = useState<UnlinkedMention[]>([]);

  // Modals & Toasts
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refactorModalOpen, setRefactorModalOpen] = useState(false);
  const [promptState, setPromptState] = useState<PromptState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const splitAreaRef = useRef<HTMLDivElement | null>(null);
  const noteBuffersRef = useRef(noteBuffers);
  noteBuffersRef.current = noteBuffers;

  const pushToast = useCallback(
    (text: string, action?: { label: string; onClick: () => void }) => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [
        ...prev,
        { id, text, actionLabel: action?.label, onAction: action?.onClick },
      ]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, action ? 5500 : 3200);
    },
    []
  );

  // Apply theme attribute to root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
  }, [settings.theme]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId]
  );

  const activeRelPath =
    activeTab?.kind === 'note' ? activeTab.relPath ?? null : null;

  useEffect(() => {
    setShowDiagnostics(false);
    if (activeRelPath) {
      setLastActiveNoteRelPath(activeRelPath);
    }
  }, [activeRelPath]);

  const activeContent =
    activeRelPath !== null ? noteBuffers[activeRelPath] ?? '' : '';

  const allRelPaths = useMemo(
    () => (vaultIndex ? Object.keys(vaultIndex.notes) : []),
    [vaultIndex]
  );

  const activeNoteRecord =
    activeRelPath && vaultIndex ? vaultIndex.notes[activeRelPath] ?? null : null;

  const activeBacklinks =
    activeRelPath && vaultIndex
      ? vaultIndex.backlinks[activeRelPath] ?? []
      : [];

  const pushHistory = useCallback(
    (relPath: string) => {
      setHistoryStack((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        if (sliced[sliced.length - 1] === relPath) return sliced;
        const next = [...sliced, relPath];
        setHistoryIndex(next.length - 1);
        return next;
      });
    },
    [historyIndex]
  );

  const openNote = useCallback(
    async (
      relPath: string,
      options?: { line?: number; col?: number; skipHistory?: boolean }
    ) => {
      const norm = normalizeRelPath(relPath);
      const tabId = `note:${norm}`;

      if (noteBuffersRef.current[norm] === undefined) {
        try {
          const content = await window.snoteAPI.readNote(norm);
          setNoteBuffers((prev) => ({ ...prev, [norm]: content }));
        } catch (err) {
          pushToast(
            `无法打开笔记 ${norm}: ${err instanceof Error ? err.message : String(err)}`
          );
          return;
        }
      }

      setTabs((prev) => {
        if (prev.some((t) => t.id === tabId)) return prev;
        return [
          ...prev,
          {
            id: tabId,
            kind: 'note',
            title: getBaseNameNoExt(norm),
            relPath: norm,
          },
        ];
      });
      setActiveTabId(tabId);

      if (!options?.skipHistory) {
        pushHistory(norm);
      }

      if (options?.line) {
        const seq = ++jumpSeqRef.current;
        setJumpTarget({ line: options.line, col: options.col ?? 1, seq });
      }
    },
    [pushHistory, pushToast]
  );

  const openGraphTab = useCallback(() => {
    const graphId = 'graph:vault';
    setTabs((prev) => {
      if (prev.some((t) => t.id === graphId)) return prev;
      return [...prev, { id: graphId, kind: 'graph', title: '全局关系图谱' }];
    });
    setActiveTabId(graphId);
  }, []);

  const openPdf = useCallback(
    (pdfPath: string, isVaultFile: boolean, displayName?: string) => {
      const norm = isVaultFile ? normalizeRelPath(pdfPath) : pdfPath;
      const tabId = `pdf:${isVaultFile ? 'vault' : 'ext'}:${norm}`;
      const base =
        displayName ??
        norm.replace(/\\/g, '/').split('/').pop()?.replace(/\.pdf$/i, '') ??
        'PDF';

      setTabs((prev) => {
        if (prev.some((t) => t.id === tabId)) return prev;
        return [
          ...prev,
          {
            id: tabId,
            kind: 'pdf',
            title: base,
            pdfPath: norm,
            isVaultPdf: isVaultFile,
          },
        ];
      });
      setActiveTabId(tabId);
    },
    []
  );

  const handleOpenExternalPdf = useCallback(async () => {
    const picked = await window.snoteAPI.selectPdfFile();
    if (!picked) return;
    openPdf(picked.path, picked.isVaultFile, picked.name.replace(/\.pdf$/i, ''));
  }, [openPdf]);

  const openSketch = useCallback((relPath: string) => {
    const norm = normalizeRelPath(relPath);
    const tabId = `sketch:${norm}`;
    const base = norm.split('/').pop()?.replace(/\.sketch\.json$/i, '') ?? '手绘草稿';
    setTabs((prev) => {
      if (prev.some((t) => t.id === tabId)) return prev;
      return [
        ...prev,
        {
          id: tabId,
          kind: 'sketch',
          title: base,
          sketchPath: norm,
        },
      ];
    });
    setActiveTabId(tabId);
  }, []);

  const handleCreateSketch = useCallback(async () => {
    const res = await window.snoteAPI.createSketch();
    setVaultIndex(res.index);
    openSketch(res.relPath);
    pushToast(`已创建手绘草稿：${res.relPath}`);
  }, [openSketch, pushToast]);

  const handleInsertSketchIntoNote = useCallback(
    async (svgRelPath: string, title: string) => {
      const targetRel = activeRelPath ?? lastActiveNoteRelPath;
      if (!targetRel) return;
      const snippet = `\n#figure(\n  image("/${normalizeRelPath(svgRelPath)}", width: 85%),\n  caption: [${title}],\n)\n`;
      const existing =
        noteBuffersRef.current[targetRel] ??
        (await window.snoteAPI.readNote(targetRel));
      const nextContent = `${existing.trimEnd()}\n${snippet}`;
      setNoteBuffers((prev) => ({ ...prev, [targetRel]: nextContent }));
      setDirtyPaths((prev) => ({ ...prev, [targetRel]: true }));
      await openNote(targetRel);
      pushToast(`已将手绘草稿插入到「${getBaseNameNoExt(targetRel)}」`);
    },
    [activeRelPath, lastActiveNoteRelPath, openNote, pushToast]
  );

  const handleSearchInRag = useCallback((query: string) => {
    setRightOpen(true);
    setRightTab('rag');
    setRagExternalQuery({ text: query, seq: ++ragQuerySeqRef.current });
  }, []);

  const handleInsertWikilinkFromRag = useCallback(
    (noteName: string) => {
      if (!activeRelPath) {
        pushToast('请先打开一篇 Typst 笔记以插入双链');
        return;
      }
      setInsertRequest({
        text: `[[${noteName}]]`,
        seq: ++insertSeqRef.current,
      });
    },
    [activeRelPath, pushToast]
  );

  // Bootstrap initial settings, vault, and Typst status
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      const [loadedSettings, typstCheck, index, hsnipsRes, initialRagStats] =
        await Promise.all([
          window.snoteAPI.getSettings(),
          window.snoteAPI.checkTypst(),
          window.snoteAPI.openVault(),
          window.snoteAPI.loadHsnips(),
          window.snoteAPI.getRagStats(),
        ]);
      if (!mounted) return;
      setSettings(loadedSettings);
      setTypstStatus(typstCheck);
      setVaultIndex(index);
      setRagStats(initialRagStats);
      if (hsnipsRes.content) {
        setParsedHsnips(parseHsnipsFile(hsnipsRes.content));
      }
      setHsnipsSourceInfo({
        path: hsnipsRes.sourcePath,
        isBundled: hsnipsRes.isBundled,
      });

      const noteKeys = Object.keys(index.notes);
      const preferred =
        noteKeys.find((k) => k.includes('欢迎使用')) ?? noteKeys[0];
      if (preferred) {
        await openNote(preferred);
      }
    };

    void init();

    const unsub = window.snoteAPI.onVaultChanged((nextIndex) => {
      setVaultIndex(nextIndex);
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  // Refresh unlinked mentions & RAG stats when active note or vault index changes
  useEffect(() => {
    void window.snoteAPI.getRagStats().then(setRagStats).catch(() => {});
    if (!activeRelPath) {
      setUnlinkedMentions([]);
      return;
    }
    let cancelled = false;
    void window.snoteAPI
      .getUnlinkedMentions(activeRelPath)
      .then((list) => {
        if (!cancelled) setUnlinkedMentions(list);
      })
      .catch(() => {
        if (!cancelled) setUnlinkedMentions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRelPath, vaultIndex]);

  // Debounced auto-save for active dirty buffer
  useEffect(() => {
    if (!activeRelPath || !dirtyPaths[activeRelPath]) return;
    const contentToSave = noteBuffers[activeRelPath];
    if (contentToSave === undefined) return;

    const timer = setTimeout(() => {
      void window.snoteAPI
        .writeNote(activeRelPath, contentToSave)
        .then((nextIndex) => {
          setVaultIndex(nextIndex);
          setDirtyPaths((prev) => ({ ...prev, [activeRelPath]: false }));
        });
    }, 500);

    return () => clearTimeout(timer);
  }, [activeRelPath, noteBuffers, dirtyPaths]);

  const saveActiveNow = useCallback(async () => {
    if (!activeRelPath) return;
    const content = noteBuffersRef.current[activeRelPath];
    if (content === undefined) return;
    const nextIndex = await window.snoteAPI.writeNote(activeRelPath, content);
    setVaultIndex(nextIndex);
    setDirtyPaths((prev) => ({ ...prev, [activeRelPath]: false }));
    pushToast(`已保存 ${getBaseNameNoExt(activeRelPath)}`);
  }, [activeRelPath, pushToast]);

  // Debounced live Typst SVG compilation
  useEffect(() => {
    if (!activeRelPath || viewMode === 'edit') return;
    const content = noteBuffers[activeRelPath];
    if (content === undefined) return;

    const timer = setTimeout(() => {
      const reqId = ++compileReqIdRef.current;
      setCompiling(true);
      void window.snoteAPI
        .compilePreview({
          content,
          relPath: activeRelPath,
          previewMode: settings.previewMode,
          theme: settings.theme,
          requestId: reqId,
        })
        .then((res) => {
          if (res.cancelled || reqId !== compileReqIdRef.current) return;
          setCompiling(false);
          setCompileDuration(res.durationMs);
          setDiagnostics(res.diagnostics);
          if (res.ok) {
            setPreviewPages(res.pages);
          }
        })
        .catch(() => {
          if (reqId === compileReqIdRef.current) setCompiling(false);
        });
    }, 240);

    return () => clearTimeout(timer);
  }, [
    activeRelPath,
    activeContent,
    viewMode,
    settings.previewMode,
    settings.theme,
    allRelPaths,
  ]);

  // Navigate [[target#heading]] (creates note if unresolved)
  const handleNavigateLink = useCallback(
    async (target: string, heading: string | null) => {
      if (!vaultIndex) return;
      const allPaths = Object.keys(vaultIndex.notes);
      let resolved = resolveWikilinkTarget(
        target,
        activeRelPath ?? '',
        allPaths
      );

      if (!resolved) {
        const created = await window.snoteAPI.createNote(target);
        setVaultIndex(created.index);
        resolved = created.relPath;
        pushToast(`已自动创建新笔记：${getBaseNameNoExt(resolved)}`);
      }

      let targetLine: number | undefined;
      if (heading) {
        const rec = vaultIndex.notes[resolved];
        const foundHeading = rec?.headings.find(
          (h) => h.text.toLowerCase() === heading.toLowerCase()
        );
        if (foundHeading) targetLine = foundHeading.line;
      }

      await openNote(resolved, { line: targetLine });
    },
    [vaultIndex, activeRelPath, openNote, pushToast]
  );

  const handleSelectGraphNode = useCallback(
    async (node: GraphNode) => {
      if (node.relPath) {
        await openNote(node.relPath);
      } else {
        await handleNavigateLink(node.label, null);
      }
    },
    [openNote, handleNavigateLink]
  );

  const handleCreateNoteConfirmed = useCallback(
    async (rawInput: string, parentFolder?: string) => {
      const clean = normalizeRelPath(rawInput);
      if (!clean) return;
      const targetRel =
        parentFolder && !clean.includes('/') ? `${parentFolder}/${clean}` : clean;
      const { relPath, index } = await window.snoteAPI.createNote(targetRel);
      setVaultIndex(index);
      await openNote(relPath);
    },
    [openNote]
  );

  const handleCreateFolderConfirmed = useCallback(
    async (rawInput: string, parentFolder?: string) => {
      const clean = normalizeRelPath(rawInput);
      if (!clean) return;
      const targetRel =
        parentFolder && !clean.includes('/') ? `${parentFolder}/${clean}` : clean;
      const index = await window.snoteAPI.createFolder(targetRel);
      setVaultIndex(index);
    },
    []
  );

  const handleOpenDailyNote = useCallback(async () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const rel = `Daily/${yyyy}-${mm}-${dd}.typ`;
    const initial = `= ${yyyy}-${mm}-${dd} 笔记日志\n\n== 今日待办\n\n- [ ] \n\n== 笔记与公式\n\n`;
    const { relPath, index } = await window.snoteAPI.createNote(rel, initial);
    setVaultIndex(index);
    await openNote(relPath);
  }, [openNote]);

  const handleRenameEntry = useCallback(
    async (oldRelPath: string, newRelPath: string) => {
      // Flush dirty buffer first
      if (dirtyPaths[oldRelPath] && noteBuffersRef.current[oldRelPath] !== undefined) {
        await window.snoteAPI.writeNote(
          oldRelPath,
          noteBuffersRef.current[oldRelPath]
        );
      }

      const { result, index } = await window.snoteAPI.renameNote(
        oldRelPath,
        newRelPath,
        settings.autoUpdateLinks
      );
      setVaultIndex(index);

      // Refresh buffers for updated files
      const updatedMap = new Set(result.updatedFiles);
      const nextBuffers = { ...noteBuffersRef.current };
      if (nextBuffers[oldRelPath] !== undefined) {
        nextBuffers[result.newRelPath] = nextBuffers[oldRelPath];
        delete nextBuffers[oldRelPath];
      }
      for (const updatedRel of updatedMap) {
        if (nextBuffers[updatedRel] !== undefined) {
          nextBuffers[updatedRel] = await window.snoteAPI.readNote(updatedRel);
        }
      }
      setNoteBuffers(nextBuffers);

      setTabs((prev) =>
        prev.map((t) =>
          t.relPath === oldRelPath
            ? {
                ...t,
                id: `note:${result.newRelPath}`,
                title: getBaseNameNoExt(result.newRelPath),
                relPath: result.newRelPath,
              }
            : t
        )
      );
      setActiveTabId((prev) =>
        prev === `note:${oldRelPath}` ? `note:${result.newRelPath}` : prev
      );

      if (result.updatedFiles.length > 0) {
        pushToast(
          `已重命名并自动更新 ${result.updatedFiles.length} 篇笔记中的双链`
        );
      } else {
        pushToast(`已重命名为 ${getBaseNameNoExt(result.newRelPath)}`);
      }
    },
    [dirtyPaths, settings.autoUpdateLinks, pushToast]
  );

  const handleDeleteEntry = useCallback(
    async (relPath: string, isFolder: boolean) => {
      const ok = window.confirm(
        isFolder
          ? `确定删除文件夹「${relPath}」及其中的所有笔记吗？`
          : `确定删除笔记「${relPath}」吗？`
      );
      if (!ok) return;

      const index = await window.snoteAPI.deleteEntry(relPath);
      setVaultIndex(index);

      setTabs((prev) => {
        const remaining = prev.filter(
          (t) =>
            !t.relPath ||
            (t.relPath !== relPath && !t.relPath.startsWith(`${relPath}/`))
        );
        if (
          activeTabId &&
          !remaining.some((t) => t.id === activeTabId)
        ) {
          setActiveTabId(remaining[remaining.length - 1]?.id ?? null);
        }
        return remaining;
      });
    },
    [activeTabId]
  );

  const handleDuplicateNote = useCallback(
    async (relPath: string) => {
      const { relPath: copyPath, index } =
        await window.snoteAPI.duplicateNote(relPath);
      setVaultIndex(index);
      await openNote(copyPath);
    },
    [openNote]
  );

  const handleLinkMention = useCallback(
    async (mention: UnlinkedMention) => {
      if (!activeNoteRecord) return;
      const res = await window.snoteAPI.linkUnlinkedMention(
        mention.sourceRelPath,
        mention.start,
        mention.end,
        mention.matchedText,
        activeNoteRecord.name
      );
      setVaultIndex(res.index);
      if (res.changed) {
        if (noteBuffersRef.current[mention.sourceRelPath] !== undefined) {
          const updatedText = await window.snoteAPI.readNote(mention.sourceRelPath);
          setNoteBuffers((prev) => ({
            ...prev,
            [mention.sourceRelPath]: updatedText,
          }));
        }
        pushToast(`已将「${mention.sourceName}」中的提及转为双链`);
      }
    },
    [activeNoteRecord, pushToast]
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const next = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveTabId(fallback ? fallback.id : null);
        }
        return next;
      });
    },
    [activeTabId]
  );

  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex >= 0 && historyIndex < historyStack.length - 1;

  const goBack = useCallback(() => {
    if (!canGoBack) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    void openNote(historyStack[nextIdx], { skipHistory: true });
  }, [canGoBack, historyIndex, historyStack, openNote]);

  const goForward = useCallback(() => {
    if (!canGoForward) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    void openNote(historyStack[nextIdx], { skipHistory: true });
  }, [canGoForward, historyIndex, historyStack, openNote]);

  const handleUpdateSettings = useCallback(
    async (partial: Partial<AppSettings>) => {
      const updated = await window.snoteAPI.updateSettings(partial);
      setSettings(updated);
      if (partial.typstPath !== undefined) {
        const check = await window.snoteAPI.checkTypst(updated.typstPath);
        setTypstStatus(check);
      }
    },
    []
  );

  const handleOpenVaultPath = useCallback(
    async (vaultPath?: string) => {
      const index = await window.snoteAPI.openVault(vaultPath);
      setVaultIndex(index);
      setTabs([]);
      setActiveTabId(null);
      setNoteBuffers({});
      setDirtyPaths({});
      setHistoryStack([]);
      setHistoryIndex(-1);
      setPreviewPages([]);
      setDiagnostics([]);
      const updated = await window.snoteAPI.getSettings();
      setSettings(updated);
      const firstKey = Object.keys(index.notes)[0];
      if (firstKey) {
        await openNote(firstKey);
      }
    },
    [openNote]
  );

  const handleSelectVault = useCallback(async () => {
    const selected = await window.snoteAPI.selectVaultFolder();
    if (selected) {
      await handleOpenVaultPath(selected);
    }
  }, [handleOpenVaultPath]);

  const handleExportPdf = useCallback(async () => {
    if (!activeRelPath) return;
    const res = await window.snoteAPI.exportPdf({
      content: activeContent,
      relPath: activeRelPath,
    });
    if (res.cancelled) return;
    if (res.ok && res.outputPath) {
      const savedPath = res.outputPath;
      void window.snoteAPI.refreshVault().then(setVaultIndex).catch(() => {});
      pushToast(`PDF 已导出：${savedPath}`, {
        label: '在 SNote 中打开',
        onClick: () => openPdf(savedPath, false),
      });
    } else {
      pushToast(`PDF 导出失败：${res.error ?? '未知错误'}`);
    }
  }, [activeRelPath, activeContent, pushToast, openPdf]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setQuickSwitcherOpen(true);
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setPromptState({ kind: 'note' });
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveActiveNow();
      } else if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        openGraphTab();
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setLeftOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === 'w') {
        if (activeTabId) {
          e.preventDefault();
          handleCloseTab(activeTabId);
        }
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    saveActiveNow,
    openGraphTab,
    activeTabId,
    handleCloseTab,
    goBack,
    goForward,
  ]);

  // Resizer drag helpers
  const startSidebarResize = (side: 'left' | 'right', e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = side === 'left' ? leftWidth : rightWidth;
    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const next =
        side === 'left'
          ? Math.min(480, Math.max(180, startW + dx))
          : Math.min(480, Math.max(200, startW - dx));
      if (side === 'left') setLeftWidth(next);
      else setRightWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      const rect = splitAreaRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const ratio = (ev.clientX - rect.left) / rect.width;
      setSplitRatio(Math.min(0.8, Math.max(0.2, ratio)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const activePathLabel =
    activeTab?.kind === 'note'
      ? activeTab.relPath ?? null
      : activeTab?.kind === 'pdf'
        ? activeTab.pdfPath ?? null
        : activeTab?.kind === 'sketch'
          ? activeTab.sketchPath ?? null
          : activeTab?.kind === 'graph'
            ? '关系图谱'
            : null;

  const totalNoteLinks =
    (activeNoteRecord?.outgoingLinks.length ?? 0) + activeBacklinks.length;
  const activeSnippetCount = settings.snippetsEnabled
    ? parsedHsnips?.snippets.length ?? 0
    : 0;

  return (
    <div className="app-shell">
      <TabBar
        vaultName={vaultIndex?.vaultName ?? 'SNote'}
        activePathLabel={activePathLabel}
        tabs={tabs}
        activeTabId={activeTabId}
        dirtyPaths={dirtyPaths}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        theme={settings.theme}
        viewMode={viewMode}
        previewMode={settings.previewMode}
        isNoteActive={activeTab?.kind === 'note'}
        onToggleLeftSidebar={() => setLeftOpen((v) => !v)}
        onToggleRightSidebar={() => setRightOpen((v) => !v)}
        onGoBack={goBack}
        onGoForward={goForward}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onNewNote={() => setPromptState({ kind: 'note' })}
        onChangeViewMode={setViewMode}
        onChangePreviewMode={(mode) =>
          void handleUpdateSettings({ previewMode: mode })
        }
        onExportPdf={() => void handleExportPdf()}
        onOpenRefactorModal={() => setRefactorModalOpen(true)}
        onOpenQuickSwitcher={() => setQuickSwitcherOpen(true)}
        onToggleTheme={() =>
          void handleUpdateSettings({
            theme: settings.theme === 'dark' ? 'light' : 'dark',
          })
        }
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="app-body">
        {leftOpen && (
          <>
            <aside className="sidebar sidebar-left" style={{ width: leftWidth }}>
              <div className="sidebar-tabs">
                <button
                  className={`sidebar-tab-btn ${leftTab === 'files' ? 'active' : ''}`}
                  onClick={() => setLeftTab('files')}
                >
                  <FolderTree size={13} />
                  文件
                </button>
                <button
                  className={`sidebar-tab-btn ${leftTab === 'search' ? 'active' : ''}`}
                  onClick={() => setLeftTab('search')}
                >
                  <Search size={13} />
                  搜索
                </button>
              </div>

              {leftTab === 'files' ? (
                <FileExplorer
                  vaultName={vaultIndex?.vaultName ?? 'SNote'}
                  tree={vaultIndex?.tree ?? []}
                  notesMap={vaultIndex?.notes ?? {}}
                  backlinksMap={vaultIndex?.backlinks ?? {}}
                  ragStats={ragStats}
                  activeRelPath={
                    activeTab?.kind === 'pdf' && activeTab.isVaultPdf
                      ? activeTab.pdfPath ?? null
                      : activeTab?.kind === 'sketch'
                        ? activeTab.sketchPath ?? null
                        : activeRelPath
                  }
                  onOpenNote={(rel) => void openNote(rel)}
                  onOpenPdf={(rel) => openPdf(rel, true)}
                  onOpenSketch={(rel) => openSketch(rel)}
                  onCreateNote={(folder) =>
                    setPromptState({ kind: 'note', parentFolder: folder })
                  }
                  onCreateFolder={(folder) =>
                    setPromptState({ kind: 'folder', parentFolder: folder })
                  }
                  onCreateSketch={() => void handleCreateSketch()}
                  onOpenDailyNote={() => void handleOpenDailyNote()}
                  onOpenExternalPdf={() => void handleOpenExternalPdf()}
                  onOpenGraph={openGraphTab}
                  onSelectVault={() => void handleSelectVault()}
                  onOpenRagPane={() => {
                    setRightOpen(true);
                    setRightTab('rag');
                  }}
                  onRenameEntry={(oldP, newP) => void handleRenameEntry(oldP, newP)}
                  onDeleteEntry={(rel, isDir) => void handleDeleteEntry(rel, isDir)}
                  onDuplicateNote={(rel) => void handleDuplicateNote(rel)}
                  onRevealEntry={(rel) => void window.snoteAPI.revealInExplorer(rel)}
                  onRefresh={() =>
                    void window.snoteAPI.refreshVault().then(setVaultIndex)
                  }
                />
              ) : (
                <SearchPane
                  onOpenNoteAtLine={(rel, line, col) =>
                    void openNote(rel, { line, col })
                  }
                />
              )}
            </aside>
            <div
              className="resizer"
              onMouseDown={(e) => startSidebarResize('left', e)}
            />
          </>
        )}

        <main className="workspace-main">
          <div className="editor-preview-area" ref={splitAreaRef}>
            {!activeTab ? (
              <div className="empty-state">
                <h2 style={{ margin: 0, color: 'var(--text-bright)' }}>
                  SNote · Typst 双链知识库
                </h2>
                <p style={{ margin: 0, maxWidth: 420, lineHeight: 1.6 }}>
                  在左侧选择一篇 `.typ` 笔记，或按下 <code>Ctrl+O</code>{' '}
                  快速搜索、<code>Ctrl+N</code> 新建笔记。
                </p>
                <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                  <button
                    className="pill-btn"
                    onClick={() => setPromptState({ kind: 'note' })}
                  >
                    新建笔记
                  </button>
                  <button className="pill-btn" onClick={openGraphTab}>
                    打开关系图谱
                  </button>
                </div>
              </div>
            ) : activeTab.kind === 'graph' ? (
              <GraphView
                mode="full"
                nodes={vaultIndex?.graph.nodes ?? []}
                edges={vaultIndex?.graph.edges ?? []}
                activeRelPath={null}
                theme={settings.theme}
                onSelectNode={(node) => void handleSelectGraphNode(node)}
              />
            ) : activeTab.kind === 'pdf' && activeTab.pdfPath ? (
              <PdfViewer
                pdfPath={activeTab.pdfPath}
                title={activeTab.title}
                isVaultFile={Boolean(activeTab.isVaultPdf)}
                onOpenCreatedNote={(rel) => void openNote(rel)}
                onNotify={pushToast}
              />
            ) : activeTab.kind === 'sketch' && activeTab.sketchPath ? (
              <SketchEditor
                relPath={activeTab.sketchPath}
                title={activeTab.title}
                canInsertToNote={Boolean(lastActiveNoteRelPath)}
                onInsertIntoActiveNote={(svgRel, sketchTitle) =>
                  void handleInsertSketchIntoNote(svgRel, sketchTitle)
                }
                onVaultUpdated={() => {
                  void window.snoteAPI.refreshVault().then(setVaultIndex).catch(() => {});
                }}
                onNotify={pushToast}
              />
            ) : (
              <>
                {viewMode !== 'preview' && activeRelPath && (
                  <div
                    className="pane-editor"
                    style={{
                      width:
                        viewMode === 'split'
                          ? `${Math.round(splitRatio * 1000) / 10}%`
                          : '100%',
                      paddingRight: viewMode === 'edit' ? 10 : 0,
                    }}
                  >
                    <div className="editor-card">
                      <div className="doc-meta-header">
                        <span className="doc-meta-filename" title={activeRelPath}>
                          {activeRelPath}
                        </span>
                        <div className="doc-meta-pills">
                          <button
                            className="meta-pill blue"
                            onClick={() => {
                              setRightOpen(true);
                              setRightTab('backlinks');
                            }}
                            title="查看反向链接与出链"
                          >
                            LINKS: {String(totalNoteLinks).padStart(2, '0')}
                          </button>
                          <button
                            className="meta-pill amber"
                            onClick={() => {
                              setRightOpen(true);
                              setRightTab('rag');
                            }}
                            title="打开双链 RAG 知识库"
                          >
                            <span className="swiss-dot-amber" />
                            RAG: {ragStats?.updatedAt ? 'SYNCED' : 'READY'}
                          </button>
                          {activeSnippetCount > 0 && (
                            <button
                              className="meta-pill"
                              onClick={() => setSettingsOpen(true)}
                              title="HyperSnips 片段规则数"
                            >
                              HSNIPS: {activeSnippetCount}
                            </button>
                          )}
                        </div>
                      </div>

                      <TypstEditor
                        relPath={activeRelPath}
                        value={activeContent}
                        theme={settings.theme}
                        fontSize={settings.editorFontSize}
                        allRelPaths={allRelPaths}
                        notesMap={vaultIndex?.notes ?? {}}
                        diagnostics={showDiagnostics ? diagnostics : []}
                        jumpTarget={jumpTarget}
                        insertRequest={insertRequest}
                        snippetsEnabled={settings.snippetsEnabled}
                        parsedHsnips={parsedHsnips}
                        onChange={(nextVal) => {
                          setNoteBuffers((prev) => ({
                            ...prev,
                            [activeRelPath]: nextVal,
                          }));
                          setDirtyPaths((prev) => ({
                            ...prev,
                            [activeRelPath]: true,
                          }));
                        }}
                        onCursorChange={(line, col) =>
                          setCursorPos({ line, col })
                        }
                        onNavigateLink={(target, heading) =>
                          void handleNavigateLink(target, heading)
                        }
                        onCreateSketchAndInsert={() => void handleCreateSketch()}
                        onSearchInRag={handleSearchInRag}
                        onOpenRefactorModal={() => setRefactorModalOpen(true)}
                      />
                    </div>
                  </div>
                )}

                {viewMode === 'split' && (
                  <div className="resizer" onMouseDown={startSplitResize} />
                )}

                {viewMode !== 'edit' && (
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    <TypstPreview
                      pages={previewPages}
                      diagnostics={diagnostics}
                      showDiagnostics={showDiagnostics}
                      compiling={compiling}
                      durationMs={compileDuration}
                      previewMode={settings.previewMode}
                      onToggleDiagnostics={() => setShowDiagnostics((v) => !v)}
                      onNavigateLink={(target, heading) =>
                        void handleNavigateLink(target, heading)
                      }
                      onJumpToDiagnostic={(line, col) => {
                        if (viewMode === 'preview') setViewMode('split');
                        const seq = ++jumpSeqRef.current;
                        setJumpTarget({ line, col, seq });
                      }}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </main>

        {rightOpen && activeTab?.kind !== 'pdf' && activeTab?.kind !== 'sketch' && (
          <>
            <div
              className="resizer"
              onMouseDown={(e) => startSidebarResize('right', e)}
            />
            <aside
              className="sidebar sidebar-right"
              style={{ width: rightWidth }}
            >
              <RightSidebar
                vaultIndex={vaultIndex}
                activeNote={activeNoteRecord}
                backlinks={activeBacklinks}
                unlinkedMentions={unlinkedMentions}
                theme={settings.theme}
                activeTab={rightTab}
                onTabChange={setRightTab}
                ragExternalQuery={ragExternalQuery}
                onOpenNoteAtLine={(rel, line, col) =>
                  void openNote(rel, { line, col })
                }
                onNavigateLink={(target, heading) =>
                  void handleNavigateLink(target, heading)
                }
                onLinkMention={(m) => void handleLinkMention(m)}
                onSelectGraphNode={(node) => void handleSelectGraphNode(node)}
                onInsertWikilink={handleInsertWikilinkFromRag}
                onNotify={pushToast}
              />
            </aside>
          </>
        )}
      </div>

      <StatusBar
        vaultName={vaultIndex?.vaultName ?? ''}
        activeRelPath={activeRelPath}
        backlinkCount={activeBacklinks.length}
        outlinkCount={activeNoteRecord?.outgoingLinks.length ?? 0}
        cursorLine={cursorPos.line}
        cursorCol={cursorPos.col}
        charCount={activeContent.length}
        typstStatus={typstStatus}
        compiling={compiling}
        snippetCount={
          settings.snippetsEnabled ? parsedHsnips?.snippets.length ?? 0 : 0
        }
        onToggleDiagnostics={
          activeRelPath ? () => setShowDiagnostics((v) => !v) : undefined
        }
      />

      <QuickSwitcher
        open={quickSwitcherOpen}
        notes={vaultIndex ? Object.values(vaultIndex.notes) : []}
        onClose={() => setQuickSwitcherOpen(false)}
        onSelectNote={(rel) => void openNote(rel)}
        onCreateNote={(name) => void handleCreateNoteConfirmed(name)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        hsnipsInfo={
          hsnipsSourceInfo
            ? {
                sourcePath: hsnipsSourceInfo.path,
                isBundled: hsnipsSourceInfo.isBundled,
                count: parsedHsnips?.snippets.length ?? 0,
              }
            : null
        }
        onReloadHsnips={async (customPath) => {
          const res = await window.snoteAPI.loadHsnips(customPath);
          setParsedHsnips(res.content ? parseHsnipsFile(res.content) : null);
          setHsnipsSourceInfo({
            path: res.sourcePath,
            isBundled: res.isBundled,
          });
        }}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onOpenVaultPath={handleOpenVaultPath}
      />

      {activeRelPath && (
        <RefactorModal
          open={refactorModalOpen}
          relPath={activeRelPath}
          content={activeContent}
          modelName={settings.ragChatModel || 'deepseek-flash'}
          notesMap={vaultIndex?.notes ?? {}}
          onClose={() => setRefactorModalOpen(false)}
          onOpenSettings={() => setSettingsOpen(true)}
          onApplyRefactor={(nextContent, count) => {
            setNoteBuffers((prev) => ({ ...prev, [activeRelPath]: nextContent }));
            setDirtyPaths((prev) => ({ ...prev, [activeRelPath]: true }));
            pushToast(
              count > 0
                ? `已应用重构结果，新增关联 ${count} 处双链`
                : '已应用大模型重构结果'
            );
          }}
        />
      )}

      <PromptModal
        open={promptState !== null}
        title={
          promptState?.kind === 'folder'
            ? '新建文件夹'
            : '新建 Typst 笔记'
        }
        placeholder={
          promptState?.kind === 'folder'
            ? '输入文件夹名称，如 物理/相对论'
            : '输入笔记名称（自动添加 .typ），如 统计力学'
        }
        confirmLabel="创建"
        onCancel={() => setPromptState(null)}
        onConfirm={(val) => {
          const current = promptState;
          setPromptState(null);
          if (!current) return;
          if (current.kind === 'note') {
            void handleCreateNoteConfirmed(val, current.parentFolder);
          } else {
            void handleCreateFolderConfirmed(val, current.parentFolder);
          }
        }}
      />

      {toasts.length > 0 && (
        <div className="toast-container">
          {toasts.map((t) => (
            <div key={t.id} className="toast-item">
              <span>{t.text}</span>
              {t.actionLabel && t.onAction && (
                <button
                  className="mini-action-btn"
                  style={{ marginLeft: 10 }}
                  onClick={() => {
                    t.onAction?.();
                    setToasts((prev) => prev.filter((item) => item.id !== t.id));
                  }}
                >
                  {t.actionLabel}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
