import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  FileDown,
  FileText,
  GitFork,
  Moon,
  PanelLeft,
  PanelRight,
  PenTool,
  Plus,
  ScrollText,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';

export interface WorkspaceTab {
  id: string;
  kind: 'note' | 'graph' | 'pdf' | 'sketch';
  title: string;
  relPath?: string;
  pdfPath?: string;
  isVaultPdf?: boolean;
  sketchPath?: string;
}

interface TabBarProps {
  vaultName: string;
  activePathLabel: string | null;
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  dirtyPaths: Record<string, boolean>;
  canGoBack: boolean;
  canGoForward: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  theme: 'dark' | 'light';
  viewMode: 'edit' | 'split' | 'preview';
  previewMode: 'note' | 'paper';
  isNoteActive: boolean;
  onToggleLeftSidebar: () => void;
  onToggleRightSidebar: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewNote: () => void;
  onChangeViewMode: (mode: 'edit' | 'split' | 'preview') => void;
  onChangePreviewMode: (mode: 'note' | 'paper') => void;
  onExportPdf: () => void;
  onOpenRefactorModal?: () => void;
  onOpenQuickSwitcher: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export const TabBar: React.FC<TabBarProps> = ({
  vaultName,
  activePathLabel,
  tabs,
  activeTabId,
  dirtyPaths,
  canGoBack,
  canGoForward,
  leftOpen,
  rightOpen,
  theme,
  viewMode,
  previewMode,
  isNoteActive,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onGoBack,
  onGoForward,
  onSelectTab,
  onCloseTab,
  onNewNote,
  onChangeViewMode,
  onChangePreviewMode,
  onExportPdf,
  onOpenRefactorModal,
  onOpenQuickSwitcher,
  onToggleTheme,
  onOpenSettings,
}) => {
  const breadcrumbParts = activePathLabel
    ? activePathLabel.replace(/\\/g, '/').split('/')
    : [];

  return (
    <div className="swiss-chrome">
      <header className="swiss-header">
        <div className="swiss-header-left">
          <div className="swiss-brand">
            <span>SNote</span>
            <span className="swiss-brand-dot" />
          </div>

          <button
            className={`icon-btn icon-btn-sm ${leftOpen ? 'active' : ''}`}
            title="切换左侧栏 (Ctrl+B)"
            onClick={onToggleLeftSidebar}
          >
            <PanelLeft size={15} />
          </button>

          <button
            className="icon-btn icon-btn-sm"
            title="后退 (Alt+←)"
            disabled={!canGoBack}
            onClick={onGoBack}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="前进 (Alt+→)"
            disabled={!canGoForward}
            onClick={onGoForward}
          >
            <ArrowRight size={14} />
          </button>

          <div className="swiss-header-divider" />

          <div className="swiss-breadcrumb" title={activePathLabel ?? vaultName}>
            <span>{vaultName || 'Vault'}</span>
            {breadcrumbParts.map((seg, idx) => (
              <React.Fragment key={`${seg}-${idx}`}>
                <span className="swiss-breadcrumb-sep">/</span>
                <span
                  className={
                    idx === breadcrumbParts.length - 1
                      ? 'swiss-breadcrumb-active'
                      : undefined
                  }
                >
                  {seg}
                </span>
              </React.Fragment>
            ))}
          </div>
        </div>

        <div className="swiss-header-right">
          {isNoteActive && (
            <>
              <div className="segmented" title="视图模式">
                <button
                  className={`segmented-btn ${viewMode === 'edit' ? 'active' : ''}`}
                  onClick={() => onChangeViewMode('edit')}
                >
                  EDIT
                </button>
                <button
                  className={`segmented-btn ${viewMode === 'split' ? 'active' : ''}`}
                  onClick={() => onChangeViewMode('split')}
                >
                  SPLIT
                </button>
                <button
                  className={`segmented-btn ${viewMode === 'preview' ? 'active' : ''}`}
                  onClick={() => onChangeViewMode('preview')}
                >
                  READ
                </button>
              </div>

              {onOpenRefactorModal && (
                <button
                  className="pill-btn swiss-ai-btn"
                  onClick={onOpenRefactorModal}
                  title="手动读取 RAG 并用大模型重构 / 关联双链"
                >
                  <span className="swiss-dot-amber" />
                  AI REFACTOR
                </button>
              )}

              <button
                className="pill-btn"
                onClick={onExportPdf}
                title="将当前 Typst 笔记导出为 PDF"
              >
                <FileDown size={13} />
                PDF
              </button>
            </>
          )}

          <button
            className="pill-btn swiss-search-trigger"
            onClick={onOpenQuickSwitcher}
            title="快速切换 / 新建笔记 (Ctrl+O)"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Search size={12} />
              Search
            </span>
            <span className="swiss-kbd">Ctrl+O</span>
          </button>

          <button
            className="icon-btn icon-btn-sm"
            title={theme === 'dark' ? '切换到浅色瑞士风格' : '切换到深色石板风格'}
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>

          <button
            className="icon-btn icon-btn-sm"
            title="设置"
            onClick={onOpenSettings}
          >
            <Settings size={14} />
          </button>

          <button
            className={`icon-btn icon-btn-sm ${rightOpen ? 'active' : ''}`}
            title="切换右侧栏（反链 / RAG / 图谱 / 大纲）"
            onClick={onToggleRightSidebar}
          >
            <PanelRight size={15} />
          </button>
        </div>
      </header>

      <div className="swiss-tabbar">
        <div className="tabs-scroll">
          {tabs.map((tab, idx) => {
            const isActive = tab.id === activeTabId;
            const isDirty = tab.relPath ? Boolean(dirtyPaths[tab.relPath]) : false;
            const numPrefix = String(idx + 1).padStart(2, '0');
            return (
              <div
                key={tab.id}
                className={`tab-item ${isActive ? 'active' : ''}`}
                onClick={() => onSelectTab(tab.id)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onCloseTab(tab.id);
                  }
                }}
                title={tab.relPath ?? tab.pdfPath ?? tab.sketchPath ?? tab.title}
              >
                <span className="tab-index">{numPrefix}</span>
                {tab.kind === 'graph' ? (
                  <GitFork size={12} style={{ flexShrink: 0, color: 'var(--accent-text)' }} />
                ) : tab.kind === 'pdf' ? (
                  <BookOpen size={12} style={{ flexShrink: 0, color: 'var(--amber)' }} />
                ) : tab.kind === 'sketch' ? (
                  <PenTool size={12} style={{ flexShrink: 0, color: 'var(--success)' }} />
                ) : (
                  <FileText size={12} style={{ flexShrink: 0, opacity: 0.75 }} />
                )}
                <span className="tab-title">{tab.title}</span>
                {isDirty && <span className="tab-dirty-dot" title="未保存修改" />}
                <button
                  className="tab-close"
                  title="关闭标签页 (Ctrl+W)"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}

          <button
            className="icon-btn icon-btn-sm"
            title="新建笔记 (Ctrl+N)"
            onClick={onNewNote}
          >
            <Plus size={14} />
          </button>
        </div>

        {isNoteActive && viewMode !== 'edit' && (
          <div className="segmented" style={{ marginBottom: 4 }} title="Typst 渲染模式">
            <button
              className={`segmented-btn ${previewMode === 'note' ? 'active' : ''}`}
              onClick={() => onChangePreviewMode('note')}
              title="自适应流式阅读页"
            >
              笔记
            </button>
            <button
              className={`segmented-btn ${previewMode === 'paper' ? 'active' : ''}`}
              onClick={() => onChangePreviewMode('paper')}
              title="保留原生 A4 纸张分页"
            >
              <ScrollText size={11} />
              纸张
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
