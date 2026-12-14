import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  Columns2,
  FileDown,
  Moon,
  PanelLeft,
  PanelRight,
  Rows2,
  ScrollText,
  Search,
  Server,
  Settings,
  Sun,
} from 'lucide-react';

interface TabBarProps {
  vaultName: string;
  activePathLabel: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  theme: 'dark' | 'light';
  viewMode: 'edit' | 'split' | 'preview';
  previewMode: 'note' | 'paper';
  isNoteActive: boolean;
  hasActiveTab: boolean;
  onToggleLeftSidebar: () => void;
  onToggleRightSidebar: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onChangeViewMode: (mode: 'edit' | 'split' | 'preview') => void;
  onChangePreviewMode: (mode: 'note' | 'paper') => void;
  onSplitRight: () => void;
  onSplitDown: () => void;
  onOpenServices: () => void;
  onOpenSnippetsReference: () => void;
  onExportPdf: () => void;
  onOpenRefactorModal?: () => void;
  onOpenQuickSwitcher: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export const TabBar: React.FC<TabBarProps> = ({
  vaultName,
  activePathLabel,
  canGoBack,
  canGoForward,
  leftOpen,
  rightOpen,
  theme,
  viewMode,
  previewMode,
  isNoteActive,
  hasActiveTab,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onGoBack,
  onGoForward,
  onChangeViewMode,
  onChangePreviewMode,
  onSplitRight,
  onSplitDown,
  onOpenServices,
  onOpenSnippetsReference,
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

              {viewMode !== 'edit' && (
                <div className="segmented" title="Typst 渲染模式">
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

          {hasActiveTab && (
            <div className="segmented" title="VS Code 式分栏视图">
              <button
                className="segmented-btn"
                onClick={onSplitRight}
                title="向右分栏 (Ctrl+Shift+\\)"
              >
                <Columns2 size={12} />
              </button>
              <button
                className="segmented-btn"
                onClick={onSplitDown}
                title="向下分栏 (Ctrl+Shift+-)"
              >
                <Rows2 size={12} />
              </button>
            </div>
          )}

          <button
            className="pill-btn"
            onClick={onOpenServices}
            title="打开本地端口服务工作台 (CIF 晶体查看器 / Jupyter Lab)"
          >
            <Server size={12} />
            PORT
          </button>

          <button
            className="pill-btn"
            onClick={onOpenSnippetsReference}
            title="查看 HyperSnips 补全规则与 Typst 符号库"
          >
            <BookMarked size={12} />
            规则
          </button>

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
    </div>
  );
};
