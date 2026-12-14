import React from 'react';
import {
  BookOpen,
  Columns2,
  FileText,
  GitFork,
  PenTool,
  Plus,
  Rows2,
  Server,
  Sparkles,
  X,
} from 'lucide-react';
import type { WorkspaceTab } from '../../shared/layout';

interface GroupTabBarProps {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  dirtyPaths: Record<string, boolean>;
  canCloseGroup: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewNote: () => void;
  onSplitRight: () => void;
  onSplitDown: () => void;
  onCloseGroup: () => void;
}

export const GroupTabBar: React.FC<GroupTabBarProps> = ({
  tabs,
  activeTabId,
  dirtyPaths,
  canCloseGroup,
  onSelectTab,
  onCloseTab,
  onNewNote,
  onSplitRight,
  onSplitDown,
  onCloseGroup,
}) => {
  return (
    <div className="swiss-tabbar group-tabbar">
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
              title={
                tab.relPath ??
                tab.pdfPath ??
                tab.sketchPath ??
                tab.serviceInitialUrl ??
                tab.title
              }
            >
              <span className="tab-index">{numPrefix}</span>
              {tab.kind === 'graph' ? (
                <GitFork
                  size={12}
                  style={{ flexShrink: 0, color: 'var(--accent-text)' }}
                />
              ) : tab.kind === 'pdf' ? (
                <BookOpen
                  size={12}
                  style={{ flexShrink: 0, color: 'var(--amber)' }}
                />
              ) : tab.kind === 'sketch' ? (
                <PenTool
                  size={12}
                  style={{ flexShrink: 0, color: 'var(--success)' }}
                />
              ) : tab.kind === 'service' ? (
                <Server
                  size={12}
                  style={{ flexShrink: 0, color: 'var(--accent)' }}
                />
              ) : tab.kind === 'snippets' ? (
                <Sparkles
                  size={12}
                  style={{ flexShrink: 0, color: 'var(--accent)' }}
                />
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

      <div className="group-split-actions">
        <button
          className="icon-btn icon-btn-sm"
          title="向右分栏"
          onClick={onSplitRight}
          disabled={tabs.length === 0}
        >
          <Columns2 size={13} />
        </button>
        <button
          className="icon-btn icon-btn-sm"
          title="向下分栏"
          onClick={onSplitDown}
          disabled={tabs.length === 0}
        >
          <Rows2 size={13} />
        </button>
        {canCloseGroup && (
          <button
            className="icon-btn icon-btn-sm"
            title="关闭当前分栏"
            onClick={onCloseGroup}
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
};
