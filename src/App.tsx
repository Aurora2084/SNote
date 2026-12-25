import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Blocks, FolderTree, ImagePlus, Search, Sigma } from 'lucide-react';
import type {
  AppSettings,
  GraphNode,
  InstalledPluginInfo,
  LocalServicePreset,
  PluginListResponse,
  RagStats,
  TypstCheckResult,
  TypstDiagnostic,
  UnlinkedMention,
  VaultIndex,
} from '../shared/types';
import {
  evaluateHsnipMatch,
  parseHsnipsFile,
  type ParsedHsnip,
  type ParsedHsnips,
} from '../shared/hsnips';
import type { TypstSymbolEntry } from '../shared/typstSymbols';
import {
  closeGroup,
  closeTabInGroup,
  createInitialLayout,
  findGroup,
  getAllGroups,
  getFirstGroupId,
  openTabInGroup,
  selectTabInGroup,
  splitGroup,
  updateSplitRatio,
  updateTabsAcrossGroups,
  type EditorGroupNode,
  type LayoutNode,
  type WorkspaceTab,
} from '../shared/layout';
import {
  escapeTypstString,
  getBaseNameNoExt,
  normalizeRelPath,
  resolveWikilinkTarget,
} from '../shared/wikilink';
import { FileExplorer } from './components/FileExplorer';
import { CompletionRulesPage } from './components/CompletionRulesPage';
import { GraphView } from './components/GraphView';
import { GroupTabBar } from './components/GroupTabBar';
import {
  ImagePasteModal,
  type PasteImagePreviewData,
} from './components/ImagePasteModal';
import { PdfViewer } from './components/PdfViewer';
import { PluginManagerPane } from './components/PluginManagerPane';
import { PromptModal } from './components/PromptModal';
import { QuickSwitcher } from './components/QuickSwitcher';
import { RefactorModal } from './components/RefactorModal';
import { RightSidebar, type RightTab } from './components/RightSidebar';
import { SearchPane } from './components/SearchPane';
import { ServiceViewport } from './components/ServiceViewport';
import { SettingsModal } from './components/SettingsModal';
import { SketchEditor } from './components/SketchEditor';
import { StatusBar } from './components/StatusBar';
import { SymbolPane, type SymbolInsertMode } from './components/SymbolPane';
import { TabBar } from './components/TabBar';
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
  servicePresets: [],
  disabledPluginIds: [],
  imagePasteMode: 'ask',
  imageLocalDir: 'Assets',
  picgoServerUrl: 'http://127.0.0.1:36677/upload',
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

interface NotePreviewEntry {
  pages: string[];
  diagnostics: TypstDiagnostic[];
  durationMs: number;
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

  // Sidebar & split layout state
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<'files' | 'search' | 'symbols' | 'plugins'>('files');
  const [leftWidth, setLeftWidth] = useState(260);
  const [rightWidth, setRightWidth] = useState(290);
  const [pluginList, setPluginList] = useState<PluginListResponse | null>(null);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);

  const [layout, setLayout] = useState<LayoutNode>(() => createInitialLayout());
  const [focusedGroupId, setFocusedGroupId] = useState<string>('group-1');
  const [groupViewModes, setGroupViewModes] = useState<
    Record<string, 'edit' | 'split' | 'preview'>
  >({});
  const [groupNoteSplitRatios, setGroupNoteSplitRatios] = useState<
    Record<string, number>
  >({});

  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  // Document buffers & preview cache
  const [noteBuffers, setNoteBuffers] = useState<Record<string, string>>({});
  const [dirtyPaths, setDirtyPaths] = useState<Record<string, boolean>>({});
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null);
  const jumpSeqRef = useRef(0);
  const [insertRequest, setInsertRequest] = useState<InsertTextRequest | null>(
    null
  );
  const insertSeqRef = useRef(0);
  const [lastActiveNoteRelPath, setLastActiveNoteRelPath] = useState<
    string | null
  >(null);
  const [rightTab, setRightTab] = useState<RightTab>('backlinks');
  const [ragExternalQuery, setRagExternalQuery] = useState<{
    text: string;
    seq: number;
  } | null>(null);
  const ragQuerySeqRef = useRef(0);

  const [previewCache, setPreviewCache] = useState<
    Record<string, NotePreviewEntry>
  >({});
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const compileReqIdRef = useRef(0);

  // Unlinked mentions
  const [unlinkedMentions, setUnlinkedMentions] = useState<UnlinkedMention[]>(
    []
  );

  // Modals & Toasts
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refactorModalOpen, setRefactorModalOpen] = useState(false);
  const [pendingImagePaste, setPendingImagePaste] = useState<{
    relPath: string;
    image: PasteImagePreviewData;
    initialError?: string | null;
  } | null>(null);
  const [promptState, setPromptState] = useState<PromptState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const noteBuffersRef = useRef(noteBuffers);
  noteBuffersRef.current = noteBuffers;
  const focusedGroupIdRef = useRef(focusedGroupId);
  focusedGroupIdRef.current = focusedGroupId;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const pushToast = useCallback(
    (text: string, action?: { label: string; onClick: () => void }) => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [
        ...prev,
        { id, text, actionLabel: action?.label, onAction: action?.onClick },
      ]);
      setTimeout(
        () => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        },
        action ? 5500 : 3200
      );
    },
    []
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
  }, [settings.theme]);

  const allGroups = useMemo(() => getAllGroups(layout), [layout]);
  const focusedGroup = useMemo(
    () => findGroup(layout, focusedGroupId) ?? allGroups[0] ?? null,
    [layout, focusedGroupId, allGroups]
  );

  useEffect(() => {
    if (focusedGroup && focusedGroup.id !== focusedGroupId) {
      setFocusedGroupId(focusedGroup.id);
    }
  }, [focusedGroup, focusedGroupId]);

  const activeTab = useMemo(
    () =>
      focusedGroup?.tabs.find((t) => t.id === focusedGroup.activeTabId) ?? null,
    [focusedGroup]
  );

  const activeRelPath =
    activeTab?.kind === 'note' ? activeTab.relPath ?? null : null;

  const focusedViewMode =
    (focusedGroup && groupViewModes[focusedGroup.id]) || 'split';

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

  const openTab = useCallback((tab: WorkspaceTab, targetGroupId?: string) => {
    setLayout((prev) => {
      const gid =
        targetGroupId && findGroup(prev, targetGroupId)
          ? targetGroupId
          : findGroup(prev, focusedGroupIdRef.current)
            ? focusedGroupIdRef.current
            : getFirstGroupId(prev);
      setFocusedGroupId(gid);
      return openTabInGroup(prev, gid, tab);
    });
  }, []);

  const openNote = useCallback(
    async (
      relPath: string,
      options?: { line?: number; col?: number; skipHistory?: boolean; groupId?: string }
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

      openTab(
        {
          id: tabId,
          kind: 'note',
          title: getBaseNameNoExt(norm),
          relPath: norm,
        },
        options?.groupId
      );

      if (!options?.skipHistory) {
        pushHistory(norm);
      }

      if (options?.line) {
        const seq = ++jumpSeqRef.current;
        setJumpTarget({ line: options.line, col: options.col ?? 1, seq });
      }
    },
    [openTab, pushHistory, pushToast]
  );

  const openGraphTab = useCallback(() => {
    openTab({ id: 'graph:vault', kind: 'graph', title: '全局关系图谱' });
  }, [openTab]);

  const openSnippetsTab = useCallback(() => {
    openTab({ id: 'snippets:reference', kind: 'snippets', title: '补全规则' });
  }, [openTab]);

  const openPdf = useCallback(
    (pdfPath: string, isVaultFile: boolean, displayName?: string) => {
      const norm = isVaultFile ? normalizeRelPath(pdfPath) : pdfPath;
      const tabId = `pdf:${isVaultFile ? 'vault' : 'ext'}:${norm}`;
      const base =
        displayName ??
        norm.replace(/\\/g, '/').split('/').pop()?.replace(/\.pdf$/i, '') ??
        'PDF';

      openTab({
        id: tabId,
        kind: 'pdf',
        title: base,
        pdfPath: norm,
        isVaultPdf: isVaultFile,
      });
    },
    [openTab]
  );

  const handleOpenExternalPdf = useCallback(async () => {
    const picked = await window.snoteAPI.selectPdfFile();
    if (!picked) return;
    openPdf(
      picked.path,
      picked.isVaultFile,
      picked.name.replace(/\.pdf$/i, '')
    );
  }, [openPdf]);

  const openSketch = useCallback(
    (relPath: string) => {
      const norm = normalizeRelPath(relPath);
      const tabId = `sketch:${norm}`;
      const base =
        norm.split('/').pop()?.replace(/\.sketch\.json$/i, '') ?? '手绘草稿';
      openTab({
        id: tabId,
        kind: 'sketch',
        title: base,
        sketchPath: norm,
      });
    },
    [openTab]
  );

  const effectiveServicePresets = useMemo<LocalServicePreset[]>(() => {
    const pluginPresets: LocalServicePreset[] = (pluginList?.installed ?? [])
      .filter((p) => p.enabled)
      .map((p) => ({
        id: `plugin:${p.manifest.id}`,
        name: p.manifest.name,
        url: p.manifest.defaultUrl,
        command: p.manifest.startCommand.replace(/\$\{pluginDir\}/gi, p.installPath),
        cwd: p.installPath,
        kind: p.manifest.kind,
        description: p.manifest.description,
      }));
    return [...pluginPresets, ...settings.servicePresets];
  }, [pluginList, settings.servicePresets]);

  const refreshPlugins = useCallback(async () => {
    try {
      const list = await window.snoteAPI.listPlugins();
      setPluginList(list);
    } catch {
      // ignore
    }
  }, []);

  const openServiceTab = useCallback(
    (preset?: LocalServicePreset, urlOverride?: string, titleOverride?: string) => {
      const chosen = preset ?? effectiveServicePresets[0];
      const presetId = chosen?.id ?? 'manual-custom';
      const tabId = `service:${presetId}`;
      openTab({
        id: tabId,
        kind: 'service',
        title: titleOverride ?? chosen?.name ?? '本地端口服务',
        servicePresetId: presetId,
        serviceInitialUrl: urlOverride ?? chosen?.url,
      });
    },
    [openTab, effectiveServicePresets]
  );

  const openPluginPanelToast = useCallback(
    (message: string) => {
      pushToast(message, {
        label: '前往插件面板',
        onClick: () => {
          setLeftOpen(true);
          setLeftTab('plugins');
        },
      });
    },
    [pushToast]
  );

  const handleOpenAssociatedFile = useCallback(
    async (relPath: string, ext: '.cif' | '.ipynb') => {
      const installedMatch = (pluginList?.installed ?? []).find((p) =>
        p.manifest.fileAssociations.some((a) => a.toLowerCase() === ext)
      );
      if (!installedMatch) {
        const label = ext === '.cif' ? 'CIF 3D 晶体结构查看器' : 'Jupyter Lab 工作台集成';
        openPluginPanelToast(`尚未安装「${label}」插件，请先安装后再打开 ${ext} 文件`);
        return;
      }
      if (!installedMatch.enabled) {
        openPluginPanelToast(`插件「${installedMatch.manifest.name}」已被禁用，请先启用`);
        return;
      }

      const preset = effectiveServicePresets.find(
        (p) => p.id === `plugin:${installedMatch.manifest.id}`
      );
      if (!preset) return;

      const baseUrl = preset.url.replace(/\/+$/, '');
      const targetUrl =
        ext === '.cif'
          ? `${baseUrl}/?file=${encodeURIComponent(normalizeRelPath(relPath))}`
          : baseUrl;
      const probe = await window.snoteAPI.probeLocalService(baseUrl);
      let resolvedUrl = targetUrl;
      if (!probe.reachable && preset.command.trim()) {
        const started = await window.snoteAPI
          .startLocalService(preset)
          .catch(() => null);
        if (started?.detectedUrl && ext !== '.cif') {
          resolvedUrl = started.detectedUrl;
        }
        void refreshPlugins();
      }
      openServiceTab(
        preset,
        resolvedUrl,
        `${ext === '.cif' ? 'CIF' : 'Jupyter'} · ${relPath.split('/').pop() ?? relPath}`
      );
    },
    [pluginList, effectiveServicePresets, openPluginPanelToast, openServiceTab, refreshPlugins]
  );

  const handleInstallCatalogPlugin = useCallback(
    async (pluginId: string) => {
      setBusyPluginId(pluginId);
      try {
        const installed = await window.snoteAPI.installPluginFromCatalog(pluginId);
        await refreshPlugins();
        pushToast(`已安装插件「${installed.manifest.name}」`);
      } catch (err) {
        pushToast(
          `安装插件失败：${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setBusyPluginId(null);
      }
    },
    [refreshPlugins, pushToast]
  );

  const handleInstallDiskPlugin = useCallback(async () => {
    try {
      const installed = await window.snoteAPI.installPluginFromDisk();
      if (!installed) return;
      await refreshPlugins();
      pushToast(`已从本地安装包安装「${installed.manifest.name}」`);
    } catch (err) {
      pushToast(
        `本地安装失败：${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [refreshPlugins, pushToast]);

  const handleTogglePluginEnabled = useCallback(
    async (pluginId: string, nextEnabled: boolean) => {
      setBusyPluginId(pluginId);
      try {
        const updated = await window.snoteAPI.setPluginEnabled(pluginId, nextEnabled);
        await refreshPlugins();
        pushToast(
          `${nextEnabled ? '已启用' : '已禁用'}插件「${updated.manifest.name}」`
        );
      } catch (err) {
        pushToast(
          `切换插件状态失败：${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setBusyPluginId(null);
      }
    },
    [refreshPlugins, pushToast]
  );

  const handleUninstallPlugin = useCallback(
    async (pluginId: string) => {
      setBusyPluginId(pluginId);
      try {
        await window.snoteAPI.uninstallPlugin(pluginId);
        setLayout((prev) =>
          updateTabsAcrossGroups(prev, (t) =>
            t.servicePresetId === `plugin:${pluginId}` ? null : t
          )
        );
        await refreshPlugins();
        pushToast(`已卸载插件 ${pluginId}`);
      } catch (err) {
        pushToast(
          `卸载插件失败：${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setBusyPluginId(null);
      }
    },
    [refreshPlugins, pushToast]
  );

  const handleLaunchPlugin = useCallback(
    async (plugin: InstalledPluginInfo) => {
      if (!plugin.enabled) {
        openPluginPanelToast(`插件「${plugin.manifest.name}」已被禁用，请先启用`);
        return;
      }
      setBusyPluginId(plugin.manifest.id);
      try {
        const preset: LocalServicePreset = {
          id: `plugin:${plugin.manifest.id}`,
          name: plugin.manifest.name,
          url: plugin.manifest.defaultUrl,
          command: plugin.manifest.startCommand.replace(
            /\$\{pluginDir\}/gi,
            plugin.installPath
          ),
          cwd: plugin.installPath,
          kind: plugin.manifest.kind,
          description: plugin.manifest.description,
        };
        const status = await window.snoteAPI.startLocalService(preset);
        await refreshPlugins();
        openServiceTab(
          preset,
          status.detectedUrl || preset.url,
          plugin.manifest.name
        );
      } catch (err) {
        pushToast(
          `启动插件失败：${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setBusyPluginId(null);
      }
    },
    [openPluginPanelToast, refreshPlugins, openServiceTab, pushToast]
  );

  const handleCreateSketch = useCallback(async () => {
    const res = await window.snoteAPI.createSketch();
    setVaultIndex(res.index);
    openSketch(res.relPath);
    pushToast(`已创建手绘草稿：${res.relPath}`);
  }, [openSketch, pushToast]);

  const insertImageSnippetIntoNote = useCallback(
    async (imageRelPath: string, caption: string) => {
      const targetRel = activeRelPath ?? lastActiveNoteRelPath;
      if (!targetRel) return;
      const snippet = `\n#figure(\n  image("/${normalizeRelPath(imageRelPath)}", width: 85%),\n  caption: [${caption}],\n)\n`;
      const existing =
        noteBuffersRef.current[targetRel] ??
        (await window.snoteAPI.readNote(targetRel));
      const nextContent = `${existing.trimEnd()}\n${snippet}`;
      setNoteBuffers((prev) => ({ ...prev, [targetRel]: nextContent }));
      setDirtyPaths((prev) => ({ ...prev, [targetRel]: true }));
      await openNote(targetRel);
      pushToast(`已将图像插入到「${getBaseNameNoExt(targetRel)}」`);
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

  const handleCopyText = useCallback(
    (text: string, label?: string) => {
      void navigator.clipboard
        .writeText(text)
        .then(() => {
          pushToast(`已复制 ${label ?? text}`);
        })
        .catch(() => {
          pushToast('复制到剪贴板失败');
        });
    },
    [pushToast]
  );

  const handleInsertSymbol = useCallback(
    (symbol: TypstSymbolEntry, mode: SymbolInsertMode) => {
      const payload =
        mode === 'smart'
          ? {
              text: symbol.markupCode,
              mathText: symbol.mathCode,
              markupText: symbol.markupCode,
            }
          : mode === 'math'
            ? { text: symbol.mathCode }
            : mode === 'markup'
              ? { text: symbol.markupCode }
              : { text: symbol.value };

      if (activeRelPath) {
        setInsertRequest({
          ...payload,
          seq: ++insertSeqRef.current,
        });
        return;
      }

      const fallbackText =
        mode === 'math'
          ? symbol.mathCode
          : mode === 'unicode'
            ? symbol.value
            : symbol.markupCode;
      void navigator.clipboard
        .writeText(fallbackText)
        .then(() => {
          pushToast(`已复制 ${fallbackText}（打开笔记后点击可直接插入）`);
        })
        .catch(() => {
          pushToast('复制到剪贴板失败');
        });
    },
    [activeRelPath, pushToast]
  );

  const handleInsertSnippetRule = useCallback(
    async (snip: ParsedHsnip) => {
      const cmTemplate = evaluateHsnipMatch(
        snip,
        [snip.trigger],
        parsedHsnips?.globalCode ?? '',
        ''
      );
      if (activeRelPath) {
        setInsertRequest({
          text: snip.body,
          cmSnippet: cmTemplate,
          seq: ++insertSeqRef.current,
        });
        return;
      }
      if (lastActiveNoteRelPath) {
        await openNote(lastActiveNoteRelPath);
        setTimeout(() => {
          setInsertRequest({
            text: snip.body,
            cmSnippet: cmTemplate,
            seq: ++insertSeqRef.current,
          });
        }, 60);
        return;
      }
      handleCopyText(snip.body, `${snip.trigger} 模板`);
    },
    [
      activeRelPath,
      lastActiveNoteRelPath,
      parsedHsnips,
      openNote,
      handleCopyText,
    ]
  );

  const handleReloadHsnips = useCallback(
    async (customPath?: string) => {
      const res = await window.snoteAPI.loadHsnips(customPath);
      setParsedHsnips(res.content ? parseHsnipsFile(res.content) : null);
      setHsnipsSourceInfo({
        path: res.sourcePath,
        isBundled: res.isBundled,
      });
      pushToast('已重新加载 HyperSnips 补全规则');
    },
    [pushToast]
  );

  // Split group actions (VS Code horizontal & vertical splitting)
  const handleSplitGroup = useCallback(
    (groupId: string, direction: 'horizontal' | 'vertical') => {
      setLayout((prev) => {
        const { layout: nextLayout, newGroupId } = splitGroup(
          prev,
          groupId,
          direction
        );
        setFocusedGroupId(newGroupId);
        return nextLayout;
      });
    },
    []
  );

  const handleCloseGroup = useCallback((groupId: string) => {
    setLayout((prev) => {
      const { layout: nextLayout, nextFocusedGroupId } = closeGroup(
        prev,
        groupId
      );
      setFocusedGroupId(nextFocusedGroupId);
      return nextLayout;
    });
  }, []);

  const handleCloseTab = useCallback((groupId: string, tabId: string) => {
    setLayout((prev) => {
      const { layout: nextLayout, nextFocusedGroupId } = closeTabInGroup(
        prev,
        groupId,
        tabId
      );
      setFocusedGroupId(nextFocusedGroupId);
      return nextLayout;
    });
  }, []);

  const handleSelectTab = useCallback((groupId: string, tabId: string) => {
    setFocusedGroupId(groupId);
    setLayout((prev) => selectTabInGroup(prev, groupId, tabId));
  }, []);

  // Bootstrap initial settings, vault, and Typst status
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      const [
        loadedSettings,
        typstCheck,
        index,
        hsnipsRes,
        initialRagStats,
        initialPlugins,
      ] = await Promise.all([
        window.snoteAPI.getSettings(),
        window.snoteAPI.checkTypst(),
        window.snoteAPI.openVault(),
        window.snoteAPI.loadHsnips(),
        window.snoteAPI.getRagStats(),
        window.snoteAPI.listPlugins(),
      ]);
      if (!mounted) return;
      setSettings(loadedSettings);
      setTypstStatus(typstCheck);
      setVaultIndex(index);
      setRagStats(initialRagStats);
      setPluginList(initialPlugins);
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

  // Debounced auto-save for active dirty buffer (and any other dirty buffers)
  useEffect(() => {
    const dirtyEntries = Object.entries(dirtyPaths).filter(([, isDirty]) => isDirty);
    if (dirtyEntries.length === 0) return;

    const timer = setTimeout(() => {
      for (const [rel] of dirtyEntries) {
        const contentToSave = noteBuffersRef.current[rel];
        if (contentToSave === undefined) continue;
        void window.snoteAPI.writeNote(rel, contentToSave).then((nextIndex) => {
          setVaultIndex(nextIndex);
          setDirtyPaths((prev) => ({ ...prev, [rel]: false }));
        });
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [noteBuffers, dirtyPaths]);

  const saveActiveNow = useCallback(async () => {
    if (!activeRelPath) return;
    const content = noteBuffersRef.current[activeRelPath];
    if (content === undefined) return;
    const nextIndex = await window.snoteAPI.writeNote(activeRelPath, content);
    setVaultIndex(nextIndex);
    setDirtyPaths((prev) => ({ ...prev, [activeRelPath]: false }));
    pushToast(`已保存 ${getBaseNameNoExt(activeRelPath)}`);
  }, [activeRelPath, pushToast]);

  // Debounced live Typst SVG compilation for active focused note
  useEffect(() => {
    if (!activeRelPath || focusedViewMode === 'edit') return;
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
          setPreviewCache((prev) => {
            const existing = prev[activeRelPath];
            return {
              ...prev,
              [activeRelPath]: {
                pages: res.ok ? res.pages : existing?.pages ?? [],
                diagnostics: res.diagnostics,
                durationMs: res.durationMs,
              },
            };
          });
        })
        .catch(() => {
          if (reqId === compileReqIdRef.current) setCompiling(false);
        });
    }, 240);

    return () => clearTimeout(timer);
  }, [
    activeRelPath,
    activeContent,
    focusedViewMode,
    settings.previewMode,
    settings.theme,
    allRelPaths,
  ]);

  // Navigate [[target#heading]] (creates note if unresolved)
  const handleNavigateLink = useCallback(
    async (target: string, heading: string | null, groupId?: string) => {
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

      await openNote(resolved, { line: targetLine, groupId });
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
      if (
        dirtyPaths[oldRelPath] &&
        noteBuffersRef.current[oldRelPath] !== undefined
      ) {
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

      setLayout((prev) =>
        updateTabsAcrossGroups(prev, (t) =>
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

      setLayout((prev) =>
        updateTabsAcrossGroups(prev, (t) =>
          !t.relPath ||
          (t.relPath !== relPath && !t.relPath.startsWith(`${relPath}/`))
            ? t
            : null
        )
      );
    },
    []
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
          const updatedText = await window.snoteAPI.readNote(
            mention.sourceRelPath
          );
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

  const canGoBack = historyIndex > 0;
  const canGoForward =
    historyIndex >= 0 && historyIndex < historyStack.length - 1;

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

  const buildPasteFilename = useCallback(
    (suggestedName: string, mimeType: string): string => {
      const trimmed = suggestedName.trim();
      if (trimmed && !/^image(\.[a-z0-9]+)?$/i.test(trimmed)) {
        return trimmed;
      }
      const subtype = mimeType.split('/')[1]?.toLowerCase() ?? 'png';
      const ext =
        subtype === 'jpeg'
          ? 'jpg'
          : subtype === 'svg+xml'
            ? 'svg'
            : subtype || 'png';
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      return `paste-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.${ext}`;
    },
    []
  );

  const formatTypstImageSnippet = useCallback((src: string, caption: string) => {
    const escaped = escapeTypstString(src);
    const cleanCaption = caption.trim();
    if (cleanCaption) {
      return `\n#figure(\n  image("${escaped}", width: 85%),\n  caption: [${cleanCaption}],\n)\n`;
    }
    return `#image("${escaped}", width: 85%)`;
  }, []);

  const insertPastedImageSnippet = useCallback(
    (targetRel: string, snippet: string) => {
      if (targetRel === activeRelPath) {
        setInsertRequest({
          text: snippet,
          seq: ++insertSeqRef.current,
        });
        return;
      }
      const existing = noteBuffersRef.current[targetRel] ?? '';
      const nextContent = `${existing.trimEnd()}\n${snippet}\n`;
      setNoteBuffers((prev) => ({ ...prev, [targetRel]: nextContent }));
      setDirtyPaths((prev) => ({ ...prev, [targetRel]: true }));
    },
    [activeRelPath]
  );

  const executeImagePaste = useCallback(
    async (
      target: 'local' | 'picgo',
      relPath: string,
      image: PasteImagePreviewData,
      options: { filename: string; caption: string; remember: boolean }
    ): Promise<string | null> => {
      if (options.remember) {
        await handleUpdateSettings({ imagePasteMode: target });
      }

      if (target === 'local') {
        try {
          const saved = await window.snoteAPI.savePastedImageLocal({
            dataUrl: image.dataUrl,
            filename: options.filename,
            targetDir: settings.imageLocalDir,
          });
          const snippet = formatTypstImageSnippet(
            `/${normalizeRelPath(saved.relPath)}`,
            options.caption
          );
          insertPastedImageSnippet(relPath, snippet);
          pushToast(`已保存图片至 ${saved.relPath}`);
          return null;
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      }

      const uploaded = await window.snoteAPI.uploadImageToPicgo({
        dataUrl: image.dataUrl,
        filename: options.filename,
        serverUrl: settings.picgoServerUrl,
      });
      if (!uploaded.ok || !uploaded.url) {
        return uploaded.error || 'PicGo 上传失败';
      }
      const snippet = formatTypstImageSnippet(uploaded.url, options.caption);
      insertPastedImageSnippet(relPath, snippet);
      pushToast('已上传图片至 PicGo 图床并插入笔记');
      return null;
    },
    [
      formatTypstImageSnippet,
      handleUpdateSettings,
      insertPastedImageSnippet,
      pushToast,
      settings.imageLocalDir,
      settings.picgoServerUrl,
    ]
  );

  const handleEditorPasteImage = useCallback(
    async (
      relPath: string,
      payload: {
        dataUrl: string;
        mimeType: string;
        suggestedName: string;
        width?: number;
        height?: number;
        byteLength?: number;
      }
    ) => {
      const image: PasteImagePreviewData = {
        dataUrl: payload.dataUrl,
        mimeType: payload.mimeType,
        suggestedName: buildPasteFilename(payload.suggestedName, payload.mimeType),
        width: payload.width,
        height: payload.height,
        byteLength: payload.byteLength,
      };

      if (settings.imagePasteMode === 'ask') {
        setPendingImagePaste({ relPath, image, initialError: null });
        return;
      }

      const err = await executeImagePaste(settings.imagePasteMode, relPath, image, {
        filename: image.suggestedName,
        caption: '',
        remember: false,
      });

      if (err) {
        if (settings.imagePasteMode === 'picgo') {
          setPendingImagePaste({ relPath, image, initialError: err });
        } else {
          pushToast(`保存图片失败：${err}`);
        }
      }
    },
    [buildPasteFilename, executeImagePaste, pushToast, settings.imagePasteMode]
  );

  const handleTriggerClipboardImagePaste = useCallback(
    async (relPath: string) => {
      const clipImg = await window.snoteAPI.readClipboardImage();
      if (!clipImg) {
        pushToast('剪切板中暂无图片');
        return;
      }
      await handleEditorPasteImage(relPath, clipImg);
    },
    [handleEditorPasteImage, pushToast]
  );

  const handleSelectHsnipsFile = useCallback(async () => {
    const picked = await window.snoteAPI.selectHsnipsFile();
    if (!picked) return;
    await handleUpdateSettings({ hsnipsPath: picked });
    await handleReloadHsnips(picked);
  }, [handleUpdateSettings, handleReloadHsnips]);

  const handleOpenVaultPath = useCallback(
    async (vaultPath?: string) => {
      const index = await window.snoteAPI.openVault(vaultPath);
      setVaultIndex(index);
      const initial = createInitialLayout();
      setLayout(initial);
      setFocusedGroupId(initial.id);
      setGroupViewModes({});
      setNoteBuffers({});
      setDirtyPaths({});
      setHistoryStack([]);
      setHistoryIndex(-1);
      setPreviewCache({});
      const updated = await window.snoteAPI.getSettings();
      setSettings(updated);
      const firstKey = Object.keys(index.notes)[0];
      if (firstKey) {
        await openNote(firstKey, { groupId: initial.id });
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
      } else if (mod && e.shiftKey && e.key === '\\') {
        e.preventDefault();
        handleSplitGroup(focusedGroupIdRef.current, 'horizontal');
      } else if (mod && e.shiftKey && (e.key === '-' || e.key === '_')) {
        e.preventDefault();
        handleSplitGroup(focusedGroupIdRef.current, 'vertical');
      } else if (mod && e.key.toLowerCase() === 'w') {
        const grp = findGroup(layoutRef.current, focusedGroupIdRef.current);
        if (grp?.activeTabId) {
          e.preventDefault();
          handleCloseTab(grp.id, grp.activeTabId);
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
    handleSplitGroup,
    handleCloseTab,
    goBack,
    goForward,
  ]);

  // Resizer drag helpers (adds body.is-resizing so <webview> never swallows mousemove)
  const startSidebarResize = (side: 'left' | 'right', e: React.MouseEvent) => {
    e.preventDefault();
    document.body.classList.add('is-resizing');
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
      document.body.classList.remove('is-resizing');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startBranchResize = (
    splitId: string,
    direction: 'horizontal' | 'vertical',
    containerEl: HTMLElement | null,
    e: React.MouseEvent
  ) => {
    e.preventDefault();
    if (!containerEl) return;
    document.body.classList.add('is-resizing');
    const onMove = (ev: MouseEvent) => {
      const rect = containerEl.getBoundingClientRect();
      const ratio =
        direction === 'horizontal'
          ? (ev.clientX - rect.left) / Math.max(rect.width, 1)
          : (ev.clientY - rect.top) / Math.max(rect.height, 1);
      setLayout((prev) => updateSplitRatio(prev, splitId, ratio));
    };
    const onUp = () => {
      document.body.classList.remove('is-resizing');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startNoteSplitResize = (
    groupId: string,
    areaEl: HTMLElement | null,
    e: React.MouseEvent
  ) => {
    e.preventDefault();
    if (!areaEl) return;
    document.body.classList.add('is-resizing');
    const onMove = (ev: MouseEvent) => {
      const rect = areaEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(
        0.8,
        Math.max(0.2, (ev.clientX - rect.left) / rect.width)
      );
      setGroupNoteSplitRatios((prev) => ({ ...prev, [groupId]: ratio }));
    };
    const onUp = () => {
      document.body.classList.remove('is-resizing');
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
          : activeTab?.kind === 'service'
            ? activeTab.title
            : activeTab?.kind === 'graph'
              ? '关系图谱'
              : activeTab?.kind === 'snippets'
                ? '补全规则'
                : null;

  const activePreviewEntry = activeRelPath
    ? previewCache[activeRelPath]
    : undefined;
  const activeDiagnostics = activePreviewEntry?.diagnostics ?? [];
  const totalNoteLinks =
    (activeNoteRecord?.outgoingLinks.length ?? 0) + activeBacklinks.length;
  const activeSnippetCount = settings.snippetsEnabled
    ? parsedHsnips?.snippets.length ?? 0
    : 0;

  const branchRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const noteAreaRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const renderGroupContent = (group: EditorGroupNode, tab: WorkspaceTab | null) => {
    if (!tab) {
      return (
        <div className="empty-state">
          <h2 style={{ margin: 0, color: 'var(--text-bright)' }}>
            SNote · Typst 双链知识库
          </h2>
          <p style={{ margin: 0, maxWidth: 420, lineHeight: 1.6 }}>
            在左侧选择笔记或 <code>.cif</code> 晶体文件，按下{' '}
            <code>Ctrl+O</code> 快速切换，或开启本地端口工作台连接 Jupyter。
          </p>
          <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              className="pill-btn"
              onClick={() => setPromptState({ kind: 'note' })}
            >
              新建笔记
            </button>
            <button className="pill-btn" onClick={openGraphTab}>
              打开关系图谱
            </button>
            <button className="pill-btn" onClick={() => openServiceTab()}>
              打开本地端口服务
            </button>
          </div>
        </div>
      );
    }

    if (tab.kind === 'graph') {
      return (
        <GraphView
          mode="full"
          nodes={vaultIndex?.graph.nodes ?? []}
          edges={vaultIndex?.graph.edges ?? []}
          activeRelPath={null}
          theme={settings.theme}
          onSelectNode={(node) => void handleSelectGraphNode(node)}
        />
      );
    }

    if (tab.kind === 'pdf' && tab.pdfPath) {
      return (
        <PdfViewer
          pdfPath={tab.pdfPath}
          title={tab.title}
          isVaultFile={Boolean(tab.isVaultPdf)}
          onOpenCreatedNote={(rel) => void openNote(rel, { groupId: group.id })}
          onNotify={pushToast}
        />
      );
    }

    if (tab.kind === 'sketch' && tab.sketchPath) {
      return (
        <SketchEditor
          relPath={tab.sketchPath}
          title={tab.title}
          canInsertToNote={Boolean(lastActiveNoteRelPath)}
          onInsertIntoActiveNote={(svgRel, sketchTitle) =>
            void insertImageSnippetIntoNote(svgRel, sketchTitle)
          }
          onVaultUpdated={() => {
            void window.snoteAPI.refreshVault().then(setVaultIndex).catch(() => {});
          }}
          onNotify={pushToast}
        />
      );
    }

    if (tab.kind === 'service') {
      return (
        <ServiceViewport
          presets={effectiveServicePresets}
          customPresets={settings.servicePresets}
          initialPresetId={tab.servicePresetId}
          initialUrlOverride={tab.serviceInitialUrl}
          canInsertToNote={Boolean(lastActiveNoteRelPath)}
          onSaveCustomPresets={(next) =>
            handleUpdateSettings({ servicePresets: next })
          }
          onInsertCaptureToNote={(assetRel, title) =>
            void insertImageSnippetIntoNote(assetRel, title)
          }
          onOpenPluginsPane={() => {
            setLeftOpen(true);
            setLeftTab('plugins');
          }}
          onNotify={pushToast}
        />
      );
    }

    if (tab.kind === 'snippets') {
      return (
        <CompletionRulesPage
          parsedHsnips={parsedHsnips}
          hsnipsSourceInfo={hsnipsSourceInfo}
          snippetsEnabled={settings.snippetsEnabled}
          hasActiveOrLastNote={Boolean(activeRelPath || lastActiveNoteRelPath)}
          onToggleSnippetsEnabled={(next) =>
            void handleUpdateSettings({ snippetsEnabled: next })
          }
          onReloadHsnips={handleReloadHsnips}
          onSelectHsnipsFile={handleSelectHsnipsFile}
          onInsertRule={(snip) => void handleInsertSnippetRule(snip)}
          onInsertSymbol={handleInsertSymbol}
          onCopyText={handleCopyText}
          onOpenSymbolSidebar={() => {
            setLeftOpen(true);
            setLeftTab('symbols');
          }}
        />
      );
    }

    const noteRel = tab.relPath!;
    const noteContent = noteBuffers[noteRel] ?? '';
    const gViewMode = groupViewModes[group.id] ?? 'split';
    const gSplitRatio = groupNoteSplitRatios[group.id] ?? 0.5;
    const isFocusedNote =
      group.id === focusedGroup?.id && noteRel === activeRelPath;
    const cachedPreview = previewCache[noteRel];
    const noteRec = vaultIndex?.notes[noteRel];
    const noteLinksCount =
      (noteRec?.outgoingLinks.length ?? 0) +
      (vaultIndex?.backlinks[noteRel]?.length ?? 0);

    return (
      <div
        className="editor-preview-area"
        ref={(el) => {
          noteAreaRefs.current[group.id] = el;
        }}
      >
        {gViewMode !== 'preview' && (
          <div
            className="pane-editor"
            style={{
              width:
                gViewMode === 'split'
                  ? `${Math.round(gSplitRatio * 1000) / 10}%`
                  : '100%',
              paddingRight: gViewMode === 'edit' ? 10 : 0,
            }}
          >
            <div className="editor-card">
              <div className="doc-meta-header">
                <span className="doc-meta-filename" title={noteRel}>
                  {noteRel}
                </span>
                <div className="doc-meta-pills">
                  <button
                    className="meta-pill blue"
                    onClick={() => {
                      setFocusedGroupId(group.id);
                      setRightOpen(true);
                      setRightTab('backlinks');
                    }}
                    title="查看反向链接与出链"
                  >
                    LINKS: {String(noteLinksCount).padStart(2, '0')}
                  </button>
                  <button
                    className="meta-pill amber"
                    onClick={() => {
                      setFocusedGroupId(group.id);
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
                      onClick={openSnippetsTab}
                      title="查看全部 HyperSnips 补全规则"
                    >
                      HSNIPS: {activeSnippetCount}
                    </button>
                  )}
                  <button
                    className="meta-pill"
                    onClick={() => {
                      setFocusedGroupId(group.id);
                      void handleTriggerClipboardImagePaste(noteRel);
                    }}
                    title="从剪切板粘贴图片（保存到本地或上传 PicGo 图床）"
                  >
                    <ImagePlus size={11} />
                    贴图
                  </button>
                </div>
              </div>

              <TypstEditor
                relPath={noteRel}
                value={noteContent}
                theme={settings.theme}
                fontSize={settings.editorFontSize}
                allRelPaths={allRelPaths}
                notesMap={vaultIndex?.notes ?? {}}
                diagnostics={
                  isFocusedNote && showDiagnostics
                    ? cachedPreview?.diagnostics ?? []
                    : []
                }
                jumpTarget={isFocusedNote ? jumpTarget : null}
                insertRequest={isFocusedNote ? insertRequest : null}
                snippetsEnabled={settings.snippetsEnabled}
                parsedHsnips={parsedHsnips}
                onChange={(nextVal) => {
                  setNoteBuffers((prev) => ({ ...prev, [noteRel]: nextVal }));
                  setDirtyPaths((prev) => ({ ...prev, [noteRel]: true }));
                }}
                onCursorChange={(line, col) => {
                  if (group.id === focusedGroupIdRef.current) {
                    setCursorPos({ line, col });
                  }
                }}
                onNavigateLink={(target, heading) =>
                  void handleNavigateLink(target, heading, group.id)
                }
                onCreateSketchAndInsert={() => void handleCreateSketch()}
                onSearchInRag={handleSearchInRag}
                onOpenRefactorModal={() => {
                  setFocusedGroupId(group.id);
                  setRefactorModalOpen(true);
                }}
                onPasteImage={(payload) => {
                  setFocusedGroupId(group.id);
                  void handleEditorPasteImage(noteRel, payload);
                }}
                onTriggerClipboardImagePaste={() => {
                  setFocusedGroupId(group.id);
                  void handleTriggerClipboardImagePaste(noteRel);
                }}
              />
            </div>
          </div>
        )}

        {gViewMode === 'split' && (
          <div
            className="resizer"
            onMouseDown={(e) =>
              startNoteSplitResize(group.id, noteAreaRefs.current[group.id], e)
            }
          />
        )}

        {gViewMode !== 'edit' && (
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
              pages={cachedPreview?.pages ?? []}
              diagnostics={cachedPreview?.diagnostics ?? []}
              showDiagnostics={isFocusedNote ? showDiagnostics : false}
              compiling={isFocusedNote ? compiling : false}
              durationMs={cachedPreview?.durationMs ?? 0}
              previewMode={settings.previewMode}
              onToggleDiagnostics={() => setShowDiagnostics((v) => !v)}
              onNavigateLink={(target, heading) =>
                void handleNavigateLink(target, heading, group.id)
              }
              onJumpToDiagnostic={(line, col) => {
                if (gViewMode === 'preview') {
                  setGroupViewModes((prev) => ({ ...prev, [group.id]: 'split' }));
                }
                const seq = ++jumpSeqRef.current;
                setJumpTarget({ line, col, seq });
              }}
            />
          </div>
        )}
      </div>
    );
  };

  const renderLayoutNode = (node: LayoutNode): React.ReactNode => {
    if (node.type === 'group') {
      const groupTab =
        node.tabs.find((t) => t.id === node.activeTabId) ?? null;
      const isFocused = node.id === focusedGroup?.id;
      return (
        <div
          key={node.id}
          className={`editor-group ${isFocused ? 'focused' : ''} ${
            allGroups.length > 1 ? 'multi' : ''
          }`}
          onMouseDown={() => setFocusedGroupId(node.id)}
        >
          <GroupTabBar
            tabs={node.tabs}
            activeTabId={node.activeTabId}
            dirtyPaths={dirtyPaths}
            canCloseGroup={allGroups.length > 1}
            onSelectTab={(tabId) => handleSelectTab(node.id, tabId)}
            onCloseTab={(tabId) => handleCloseTab(node.id, tabId)}
            onNewNote={() => {
              setFocusedGroupId(node.id);
              setPromptState({ kind: 'note' });
            }}
            onSplitRight={() => handleSplitGroup(node.id, 'horizontal')}
            onSplitDown={() => handleSplitGroup(node.id, 'vertical')}
            onCloseGroup={() => handleCloseGroup(node.id)}
          />
          <div className="editor-group-body">
            {renderGroupContent(node, groupTab)}
          </div>
        </div>
      );
    }

    const isHorizontal = node.direction === 'horizontal';
    return (
      <div
        key={node.id}
        ref={(el) => {
          branchRefs.current[node.id] = el;
        }}
        className={`split-branch split-${node.direction}`}
      >
        <div
          className="split-child"
          style={{
            flex: `0 0 ${Math.round(node.ratio * 1000) / 10}%`,
          }}
        >
          {renderLayoutNode(node.first)}
        </div>
        <div
          className={`split-resizer ${
            isHorizontal ? 'split-resizer-h' : 'split-resizer-v'
          }`}
          onMouseDown={(e) =>
            startBranchResize(
              node.id,
              node.direction,
              branchRefs.current[node.id],
              e
            )
          }
        />
        <div className="split-child" style={{ flex: 1 }}>
          {renderLayoutNode(node.second)}
        </div>
      </div>
    );
  };

  return (
    <div className="app-shell">
      <TabBar
        vaultName={vaultIndex?.vaultName ?? 'SNote'}
        activePathLabel={activePathLabel}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        theme={settings.theme}
        viewMode={focusedViewMode}
        previewMode={settings.previewMode}
        isNoteActive={activeTab?.kind === 'note'}
        hasActiveTab={Boolean(activeTab)}
        onToggleLeftSidebar={() => setLeftOpen((v) => !v)}
        onToggleRightSidebar={() => setRightOpen((v) => !v)}
        onGoBack={goBack}
        onGoForward={goForward}
        onChangeViewMode={(mode) => {
          if (!focusedGroup) return;
          setGroupViewModes((prev) => ({ ...prev, [focusedGroup.id]: mode }));
        }}
        onChangePreviewMode={(mode) =>
          void handleUpdateSettings({ previewMode: mode })
        }
        onSplitRight={() =>
          focusedGroup && handleSplitGroup(focusedGroup.id, 'horizontal')
        }
        onSplitDown={() =>
          focusedGroup && handleSplitGroup(focusedGroup.id, 'vertical')
        }
        onOpenServices={() => openServiceTab()}
        onOpenSnippetsReference={openSnippetsTab}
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
                <button
                  className={`sidebar-tab-btn ${leftTab === 'symbols' ? 'active' : ''}`}
                  onClick={() => setLeftTab('symbols')}
                  title="Typst 符号面板"
                >
                  <Sigma size={13} />
                  符号
                </button>
                <button
                  className={`sidebar-tab-btn ${leftTab === 'plugins' ? 'active' : ''}`}
                  onClick={() => {
                    setLeftTab('plugins');
                    void refreshPlugins();
                  }}
                >
                  <Blocks size={13} />
                  插件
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
                  onOpenCifFile={(rel) => void handleOpenAssociatedFile(rel, '.cif')}
                  onOpenIpynbFile={(rel) =>
                    void handleOpenAssociatedFile(rel, '.ipynb')
                  }
                  onOpenServices={() => openServiceTab()}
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
                  onRenameEntry={(oldP, newP) =>
                    void handleRenameEntry(oldP, newP)
                  }
                  onDeleteEntry={(rel, isDir) =>
                    void handleDeleteEntry(rel, isDir)
                  }
                  onDuplicateNote={(rel) => void handleDuplicateNote(rel)}
                  onRevealEntry={(rel) =>
                    void window.snoteAPI.revealInExplorer(rel)
                  }
                  onRefresh={() =>
                    void window.snoteAPI.refreshVault().then(setVaultIndex)
                  }
                />
              ) : leftTab === 'search' ? (
                <SearchPane
                  onOpenNoteAtLine={(rel, line, col) =>
                    void openNote(rel, { line, col })
                  }
                />
              ) : leftTab === 'symbols' ? (
                <SymbolPane
                  hasActiveNote={Boolean(activeRelPath)}
                  snippetsEnabled={settings.snippetsEnabled}
                  snippetCount={parsedHsnips?.snippets.length ?? 0}
                  onInsertSymbol={handleInsertSymbol}
                  onCopyText={handleCopyText}
                  onOpenSnippetsReference={openSnippetsTab}
                  onToggleSnippetsEnabled={(next) =>
                    void handleUpdateSettings({ snippetsEnabled: next })
                  }
                />
              ) : (
                <PluginManagerPane
                  pluginList={pluginList}
                  busyPluginId={busyPluginId}
                  onRefresh={() => void refreshPlugins()}
                  onInstallFromCatalog={(id) => void handleInstallCatalogPlugin(id)}
                  onInstallFromDisk={() => void handleInstallDiskPlugin()}
                  onToggleEnabled={(id, en) =>
                    void handleTogglePluginEnabled(id, en)
                  }
                  onUninstall={(id) => void handleUninstallPlugin(id)}
                  onLaunchPlugin={(plug) => void handleLaunchPlugin(plug)}
                />
              )}
            </aside>
            <div
              className="resizer"
              onMouseDown={(e) => startSidebarResize('left', e)}
            />
          </>
        )}

        <main className="workspace-main">{renderLayoutNode(layout)}</main>

        {rightOpen &&
          activeTab?.kind !== 'pdf' &&
          activeTab?.kind !== 'sketch' &&
          activeTab?.kind !== 'service' &&
          activeTab?.kind !== 'snippets' && (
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
        onOpenSnippetsReference={openSnippetsTab}
        onToggleDiagnostics={
          activeRelPath && activeDiagnostics.length >= 0
            ? () => setShowDiagnostics((v) => !v)
            : undefined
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
        onReloadHsnips={handleReloadHsnips}
        onOpenSnippetsReference={openSnippetsTab}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onOpenVaultPath={handleOpenVaultPath}
      />

      <ImagePasteModal
        open={pendingImagePaste !== null}
        image={pendingImagePaste?.image ?? null}
        localDir={settings.imageLocalDir}
        picgoServerUrl={settings.picgoServerUrl}
        initialError={pendingImagePaste?.initialError ?? null}
        onCancel={() => setPendingImagePaste(null)}
        onConfirm={async (target, options) => {
          if (!pendingImagePaste) return '未找到待粘贴的图片';
          const err = await executeImagePaste(
            target,
            pendingImagePaste.relPath,
            pendingImagePaste.image,
            options
          );
          if (!err) {
            setPendingImagePaste(null);
          }
          return err;
        }}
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
          promptState?.kind === 'folder' ? '新建文件夹' : '新建 Typst 笔记'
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
