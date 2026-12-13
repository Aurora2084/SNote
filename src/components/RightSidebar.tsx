import React, { useState } from 'react';
import {
  ArrowUpRight,
  Database,
  GitFork,
  Link2,
  ListTree,
  PlusCircle,
} from 'lucide-react';
import type {
  BacklinkOccurrence,
  GraphNode,
  NoteRecord,
  UnlinkedMention,
  VaultIndex,
} from '../../shared/types';
import { GraphView } from './GraphView';
import { RagPane } from './RagPane';

export type RightTab = 'backlinks' | 'outlinks' | 'localGraph' | 'outline' | 'rag';

interface RightSidebarProps {
  vaultIndex: VaultIndex | null;
  activeNote: NoteRecord | null;
  backlinks: BacklinkOccurrence[];
  unlinkedMentions: UnlinkedMention[];
  theme: 'dark' | 'light';
  activeTab?: RightTab;
  onTabChange?: (tab: RightTab) => void;
  ragExternalQuery?: { text: string; seq: number } | null;
  onOpenNoteAtLine: (relPath: string, line: number, col?: number) => void;
  onNavigateLink: (target: string, heading: string | null) => void;
  onLinkMention: (mention: UnlinkedMention) => void;
  onSelectGraphNode: (node: GraphNode) => void;
  onInsertWikilink?: (noteName: string) => void;
  onNotify: (msg: string) => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  vaultIndex,
  activeNote,
  backlinks,
  unlinkedMentions,
  theme,
  activeTab,
  onTabChange,
  ragExternalQuery,
  onOpenNoteAtLine,
  onNavigateLink,
  onLinkMention,
  onSelectGraphNode,
  onInsertWikilink,
  onNotify,
}) => {
  const [internalTab, setInternalTab] = useState<RightTab>('backlinks');
  const tab = activeTab ?? internalTab;
  const setTab = (next: RightTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const outlinks = activeNote?.outgoingLinks ?? [];
  const headings = activeNote?.headings ?? [];

  // Group backlinks by source note
  const groupedBacklinks = new Map<string, BacklinkOccurrence[]>();
  for (const bl of backlinks) {
    const arr = groupedBacklinks.get(bl.sourceRelPath) ?? [];
    arr.push(bl);
    groupedBacklinks.set(bl.sourceRelPath, arr);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="sidebar-tabs">
        <button
          className={`sidebar-tab-btn ${tab === 'backlinks' ? 'active' : ''}`}
          onClick={() => setTab('backlinks')}
          title="反向链接与未链接提及"
        >
          <Link2 size={13} />
          反链
          <span className="badge-count">{backlinks.length}</span>
        </button>

        <button
          className={`sidebar-tab-btn ${tab === 'outlinks' ? 'active' : ''}`}
          onClick={() => setTab('outlinks')}
          title="当前笔记的出链"
        >
          <ArrowUpRight size={13} />
          出链
          <span className="badge-count">{outlinks.length}</span>
        </button>

        <button
          className={`sidebar-tab-btn ${tab === 'localGraph' ? 'active' : ''}`}
          onClick={() => setTab('localGraph')}
          title="局部关系图谱"
        >
          <GitFork size={13} />
          图谱
        </button>

        <button
          className={`sidebar-tab-btn ${tab === 'outline' ? 'active' : ''}`}
          onClick={() => setTab('outline')}
          title="Typst 章节大纲"
        >
          <ListTree size={13} />
          大纲
        </button>

        <button
          className={`sidebar-tab-btn ${tab === 'rag' ? 'active' : ''}`}
          onClick={() => setTab('rag')}
          title="双链 RAG 知识库检索与问答"
        >
          <Database size={13} />
          RAG
        </button>
      </div>

      <div className="sidebar-content">
        {tab === 'rag' ? (
          <RagPane
            externalQuery={ragExternalQuery}
            onOpenNoteAtLine={(rel, line) => onOpenNoteAtLine(rel, line, 1)}
            onInsertWikilink={onInsertWikilink}
            onNotify={onNotify}
          />
        ) : !activeNote ? (
          <div className="empty-state" style={{ fontSize: 12 }}>
            打开一篇笔记以查看双链与大纲
          </div>
        ) : tab === 'backlinks' ? (
          <>
            <div className="swiss-card" style={{ marginBottom: 8 }}>
              <div className="panel-section-header">
                <span>BACKLINKS [{String(backlinks.length).padStart(2, '0')}]</span>
              </div>

              {groupedBacklinks.size === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>
                  暂无其他笔记链接到「{activeNote.name}」
                </div>
              ) : (
                Array.from(groupedBacklinks.entries()).map(([srcRel, items]) => (
                  <div key={srcRel} className="mention-card">
                    <div
                      className="mention-source"
                      onClick={() => onOpenNoteAtLine(srcRel, items[0].line, items[0].col)}
                    >
                      <span>→ {items[0].sourceName}</span>
                      <span className="badge-count">{items.length}</span>
                    </div>
                    {items.map((occ, idx) => (
                      <div
                        key={`${occ.line}:${occ.col}:${idx}`}
                        className="mention-snippet"
                        onClick={() => onOpenNoteAtLine(srcRel, occ.line, occ.col)}
                      >
                        <span style={{ color: 'var(--text-faint)', marginRight: 6 }}>
                          L{occ.line}
                        </span>
                        {occ.context}
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>

            <div className="swiss-card" style={{ marginTop: 8 }}>
              <div className="panel-section-header">
                <span>UNLINKED MENTIONS [{String(unlinkedMentions.length).padStart(2, '0')}]</span>
              </div>

              {unlinkedMentions.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>
                  未发现提及「{activeNote.name}」的纯文本
                </div>
              ) : (
                unlinkedMentions.map((m, idx) => (
                  <div
                    key={`${m.sourceRelPath}:${m.start}:${idx}`}
                    className="mention-card"
                  >
                    <div className="mention-source">
                      <span
                        onClick={() =>
                          onOpenNoteAtLine(m.sourceRelPath, m.line, m.col)
                        }
                      >
                        {m.sourceName}
                      </span>
                      <button
                        className="mini-action-btn"
                        onClick={() => onLinkMention(m)}
                        title="将此处纯文本一键转换为 [[双链]]"
                      >
                        链接
                      </button>
                    </div>
                    <div
                      className="mention-snippet"
                      onClick={() =>
                        onOpenNoteAtLine(m.sourceRelPath, m.line, m.col)
                      }
                    >
                      <span style={{ color: 'var(--text-faint)', marginRight: 6 }}>
                        L{m.line}
                      </span>
                      {m.context}
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        ) : tab === 'outlinks' ? (
          <div className="swiss-card">
            <div className="panel-section-header">
              <span>OUTGOING LINKS [{String(outlinks.length).padStart(2, '0')}]</span>
            </div>

            {outlinks.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>
                输入 [[笔记名]] 即可创建双向链接
              </div>
            ) : (
              outlinks.map((lnk, idx) => (
                <div
                  key={`${lnk.start}:${idx}`}
                  className="mention-card"
                  style={{ cursor: 'pointer' }}
                  onClick={() => onNavigateLink(lnk.target, lnk.heading)}
                >
                  <div className="mention-source">
                    <span
                      style={{
                        color: lnk.resolvedRelPath
                          ? 'var(--accent-text)'
                          : 'var(--accent-unresolved)',
                      }}
                    >
                      {lnk.target}
                      {lnk.heading ? `#${lnk.heading}` : ''}
                    </span>
                    {!lnk.resolvedRelPath ? (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          fontSize: 11,
                          color: 'var(--text-muted)',
                        }}
                      >
                        <PlusCircle size={11} />
                        点击创建
                      </span>
                    ) : (
                      <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                        L{lnk.line}
                      </span>
                    )}
                  </div>
                  {lnk.alias && (
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      显示别名: {lnk.alias}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        ) : tab === 'localGraph' ? (
          <div style={{ width: '100%', height: '100%', minHeight: 320 }}>
            <GraphView
              mode="local"
              nodes={vaultIndex?.graph.nodes ?? []}
              edges={vaultIndex?.graph.edges ?? []}
              activeRelPath={activeNote.relPath}
              theme={theme}
              onSelectNode={onSelectGraphNode}
            />
          </div>
        ) : (
          <div className="swiss-card">
            <div className="panel-section-header">
              <span>DOCUMENT OUTLINE [{String(headings.length).padStart(2, '0')}]</span>
            </div>

            {headings.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>
                使用 `= 一级标题`、`== 二级标题` 生成大纲
              </div>
            ) : (
              headings.map((h, idx) => (
                <div
                  key={`${h.line}:${idx}`}
                  className="outline-item"
                  style={{ paddingLeft: 8 + (h.level - 1) * 14 }}
                  onClick={() => onOpenNoteAtLine(activeNote.relPath, h.line, 1)}
                >
                  <span
                    style={{
                      flex: 1,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h.text}
                  </span>
                  <span style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                    L{h.line}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
