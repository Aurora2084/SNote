import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  Database,
  Link2,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import type {
  RagAskResult,
  RagQueryResult,
  RagSearchHit,
  RagStats,
} from '../../shared/types';

interface RagPaneProps {
  externalQuery?: { text: string; seq: number } | null;
  onOpenNoteAtLine: (relPath: string, line: number) => void;
  onInsertWikilink?: (noteName: string) => void;
  onNotify: (msg: string) => void;
}

export const RagPane: React.FC<RagPaneProps> = ({
  externalQuery,
  onOpenNoteAtLine,
  onInsertWikilink,
  onNotify,
}) => {
  const [stats, setStats] = useState<RagStats | null>(null);
  const [mode, setMode] = useState<'retrieve' | 'ask'>('retrieve');
  const [query, setQuery] = useState('');
  const [includeLinkedNeighbors, setIncludeLinkedNeighbors] = useState(true);
  const [loading, setLoading] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  const [queryResult, setQueryResult] = useState<RagQueryResult | null>(null);
  const [askResult, setAskResult] = useState<RagAskResult | null>(null);

  const loadStats = useCallback(async () => {
    const s = await window.snoteAPI.getRagStats();
    setStats(s);
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const runSearch = useCallback(
    async (textToRun: string, targetMode = mode) => {
      const trimmed = textToRun.trim();
      if (!trimmed) return;
      setLoading(true);
      try {
        if (targetMode === 'ask') {
          const res = await window.snoteAPI.askRag(trimmed, {
            topK: 8,
            includeLinkedNeighbors,
          });
          setAskResult(res);
          setQueryResult(null);
        } else {
          const res = await window.snoteAPI.queryRag(trimmed, {
            topK: 10,
            includeLinkedNeighbors,
          });
          setQueryResult(res);
          setStats(res.stats);
          setAskResult(null);
        }
      } finally {
        setLoading(false);
      }
    },
    [mode, includeLinkedNeighbors]
  );

  useEffect(() => {
    if (externalQuery && externalQuery.text.trim()) {
      setQuery(externalQuery.text);
      setMode('retrieve');
      void runSearch(externalQuery.text, 'retrieve');
    }
  }, [externalQuery]);

  const handleRebuild = async () => {
    setRebuilding(true);
    try {
      const s = await window.snoteAPI.rebuildRagIndex();
      setStats(s);
      onNotify(`双链 RAG 索引已更新：${s.noteCount} 篇笔记 / ${s.chunkCount} 个切片`);
    } finally {
      setRebuilding(false);
    }
  };

  const hits: RagSearchHit[] =
    mode === 'ask' ? askResult?.hits ?? [] : queryResult?.hits ?? [];

  return (
    <div className="rag-pane">
      <div className="rag-header">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, fontSize: 12.5, color: 'var(--text-bright)' }}>
            <Database size={13} style={{ color: 'var(--accent-text)' }} />
            双链 RAG 知识库
          </span>
          <button
            className="mini-action-btn"
            disabled={rebuilding}
            onClick={() => void handleRebuild()}
            title="重新切分并持久化 .snote-rag/index.json"
          >
            <RefreshCw size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
            {rebuilding ? '构建中…' : '重建索引'}
          </button>
        </div>

        <div className="rag-stats-line">
          <span>
            {stats
              ? `${stats.noteCount} 笔记 · ${stats.chunkCount} 切片 · ${stats.linkEdgeCount} 双链`
              : '未索引'}
          </span>
          <span className="badge-count">
            {stats?.embeddingMode === 'api' ? 'API 向量' : '本地 GraphRAG'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
          <div className="segmented">
            <button
              className={`segmented-btn ${mode === 'retrieve' ? 'active' : ''}`}
              onClick={() => setMode('retrieve')}
            >
              <Search size={11} />
              检索
            </button>
            <button
              className={`segmented-btn ${mode === 'ask' ? 'active' : ''}`}
              onClick={() => setMode('ask')}
            >
              <Sparkles size={11} />
              问答
            </button>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-muted)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeLinkedNeighbors}
              onChange={(e) => setIncludeLinkedNeighbors(e.target.checked)}
            />
            双链扩展
          </label>
        </div>

        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input
            className="search-input"
            style={{ height: 28, fontSize: 12 }}
            placeholder={
              mode === 'ask'
                ? '基于双链知识库提问…'
                : '检索公式、概念或双链关联内容…'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void runSearch(query);
            }}
          />
          <button
            className="pill-btn"
            style={{ height: 28, flexShrink: 0 }}
            disabled={loading}
            onClick={() => void runSearch(query)}
          >
            {loading ? '…' : mode === 'ask' ? '提问' : '检索'}
          </button>
        </div>
      </div>

      <div className="sidebar-content" style={{ padding: 10 }}>
        {askResult && (
          <div className="rag-answer-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="badge-count">
                {askResult.mode === 'llm' ? 'LLM 综合回答' : '本地 GraphRAG 摘要'}
              </span>
              {askResult.promptContext && (
                <button
                  className="mini-action-btn"
                  onClick={() => {
                    void navigator.clipboard.writeText(askResult.promptContext);
                    onNotify('已复制检索上下文，可直接粘贴给外部大模型');
                  }}
                >
                  <Copy size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
                  复制上下文
                </button>
              )}
            </div>
            <div className="rag-answer-text">{askResult.answer}</div>
          </div>
        )}

        {hits.length === 0 ? (
          <div className="empty-state" style={{ fontSize: 12 }}>
            {queryResult || askResult
              ? '未检索到匹配片段'
              : '所有双链笔记已自动持久化索引至 .snote-rag/index.json，输入关键词即可检索或问答。'}
          </div>
        ) : (
          hits.map((hit) => {
            const pct = Math.round(Math.min(1, hit.score) * 100);
            return (
              <div key={hit.chunk.id} className="rag-hit-card">
                <div className="rag-hit-top">
                  <span
                    className="rag-hit-title"
                    onClick={() =>
                      onOpenNoteAtLine(hit.chunk.noteRelPath, hit.chunk.startLine)
                    }
                  >
                    {hit.chunk.noteName} · {hit.chunk.heading}
                  </span>
                  <span className={`rag-score-pill ${pct >= 70 ? 'high' : 'mid'}`}>
                    {pct}%
                  </span>
                </div>

              {(hit.viaLinkedFrom ||
                hit.chunk.outgoingLinks.length > 0 ||
                hit.chunk.incomingLinks.length > 0) && (
                <div className="rag-hit-links">
                  {hit.viaLinkedFrom && (
                    <span className="rag-link-tag boost">
                      <Link2 size={10} />
                      双链扩展 ← {hit.viaLinkedFrom}
                    </span>
                  )}
                  <span className="rag-link-tag">
                    出链 {hit.chunk.outgoingLinks.length} / 反链 {hit.chunk.incomingLinks.length}
                  </span>
                </div>
              )}

              <div
                className="mention-snippet"
                onClick={() =>
                  onOpenNoteAtLine(hit.chunk.noteRelPath, hit.chunk.startLine)
                }
              >
                <span style={{ color: 'var(--text-faint)', marginRight: 6 }}>
                  L{hit.chunk.startLine}-{hit.chunk.endLine}
                </span>
                {hit.chunk.text.length > 220
                  ? `${hit.chunk.text.slice(0, 220)}…`
                  : hit.chunk.text}
              </div>

              {onInsertWikilink && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                  <button
                    className="mini-action-btn"
                    onClick={() => onInsertWikilink(hit.chunk.noteName)}
                  >
                    插入 [[{hit.chunk.noteName}]]
                  </button>
                </div>
              )}
            </div>
            );
          })
        )}
      </div>
    </div>
  );
};
