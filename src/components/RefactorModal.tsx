import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Database,
  Link2,
  Loader2,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  LlmRefactorResult,
  NoteRecord,
  RefactorLinkSuggestion,
  RefactorMode,
} from '../../shared/types';
import {
  applySelectedSuggestions,
  computeLineDiff,
} from '../../shared/refactor';

interface RefactorModalProps {
  open: boolean;
  relPath: string;
  content: string;
  modelName: string;
  notesMap: Record<string, NoteRecord>;
  onClose: () => void;
  onOpenSettings: () => void;
  onApplyRefactor: (nextContent: string, appliedLinkCount: number) => void;
}

export const RefactorModal: React.FC<RefactorModalProps> = ({
  open,
  relPath,
  content,
  modelName,
  notesMap,
  onClose,
  onOpenSettings,
  onApplyRefactor,
}) => {
  const [mode, setMode] = useState<RefactorMode>('link-only');
  const [customInstruction, setCustomInstruction] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<LlmRefactorResult | null>(null);
  const [suggestions, setSuggestions] = useState<RefactorLinkSuggestion[]>([]);
  const [previewContent, setPreviewContent] = useState('');

  useEffect(() => {
    if (open) {
      setResult(null);
      setSuggestions([]);
      setPreviewContent('');
      setLoading(false);
    }
  }, [open, relPath]);

  const handleRunRefactor = async () => {
    setLoading(true);
    setResult(null);
    try {
      const res = await window.snoteAPI.refactorNoteWithLlm({
        relPath,
        content,
        mode,
        customInstruction: customInstruction.trim() || undefined,
      });
      setResult(res);
      setSuggestions(res.suggestions);
      setPreviewContent(res.refactoredContent);
    } finally {
      setLoading(false);
    }
  };

  const toggleSuggestion = (id: string) => {
    const nextSugs = suggestions.map((s) =>
      s.id === id ? { ...s, applied: !s.applied } : s
    );
    setSuggestions(nextSugs);

    if (result?.mode === 'link-only') {
      setPreviewContent(
        applySelectedSuggestions(content, nextSugs, relPath, notesMap)
      );
    }
  };

  const diffLines = useMemo(() => {
    if (!result?.ok) return [];
    return computeLineDiff(content, previewContent || result.refactoredContent);
  }, [result, content, previewContent]);

  const hasChanges =
    Boolean(result?.ok) &&
    (previewContent || result?.refactoredContent) !== content;

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card refactor-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="refactor-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} style={{ color: 'var(--accent-text)' }} />
            <strong style={{ fontSize: 14, color: 'var(--text-bright)' }}>
              大模型智能重构与双链关联
            </strong>
            <span className="badge-count">{modelName || 'deepseek-flash'}</span>
          </div>
          <button className="icon-btn icon-btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="refactor-modal-body">
          <div className="refactor-controls">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div className="segmented">
                <button
                  className={`segmented-btn ${mode === 'link-only' ? 'active' : ''}`}
                  onClick={() => setMode('link-only')}
                  title="仅将正文概念关联到已有 [[双链]]，不改动任何公式、代码或原文结构"
                >
                  <Link2 size={12} />
                  智能关联双链（安全）
                </button>
                <button
                  className={`segmented-btn ${mode === 'full-refactor' ? 'active' : ''}`}
                  onClick={() => setMode('full-refactor')}
                  title="结合 RAG 知识库优化 Typst 结构与排版并关联双链"
                >
                  <Sparkles size={12} />
                  全文重构 + 关联双链
                </button>
              </div>

              <button
                className="pill-btn"
                style={{
                  background: 'var(--accent)',
                  borderColor: 'var(--accent)',
                  color: '#ffffff',
                }}
                disabled={loading}
                onClick={() => void handleRunRefactor()}
              >
                {loading ? (
                  <>
                    <Loader2 size={13} className="spin-icon" />
                    正在读取 RAG 并分析…
                  </>
                ) : (
                  <>
                    <Database size={13} />
                    读取 RAG 并开始重构
                  </>
                )}
              </button>
            </div>

            <input
              className="search-input"
              style={{ height: 28, fontSize: 12 }}
              placeholder="可选额外指令（例如：重点关联物理与数学概念，保持现有公式不变）…"
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !loading) {
                  void handleRunRefactor();
                }
              }}
            />
          </div>

          {!result && !loading && (
            <div className="empty-state" style={{ padding: '28px 16px', fontSize: 12.5 }}>
              <Database size={26} style={{ color: 'var(--accent-text)' }} />
              <div style={{ color: 'var(--text-bright)', fontWeight: 600 }}>
                手动触发 · 不自动调用大模型
              </div>
              <div style={{ maxWidth: 460, lineHeight: 1.6 }}>
                点击上方「读取 RAG 并开始重构」后，SNote 将从本地{' '}
                <code>.snote-rag/index.json</code> 检索关联笔记与双链上下文，发送给{' '}
                <strong>{modelName || 'deepseek-flash'}</strong>{' '}
                分析并生成带 Diff 预览的双链修改建议。
              </div>
            </div>
          )}

          {result && !result.ok && (
            <div className="refactor-error-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--danger)', fontWeight: 600 }}>
                <AlertCircle size={15} />
                <span>{result.error || '大模型调用失败'}</span>
              </div>
              {result.missingApiKey && (
                <button
                  className="pill-btn"
                  style={{ marginTop: 10 }}
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                >
                  <Settings size={13} />
                  前往设置填写 DeepSeek API Key
                </button>
              )}
            </div>
          )}

          {result && result.ok && (
            <>
              <div className="refactor-summary-bar">
                <div style={{ flex: 1 }}>
                  <strong style={{ color: 'var(--text-bright)', marginRight: 8 }}>
                    分析结果：
                  </strong>
                  <span>{result.summary}</span>
                </div>
                <span className="badge-count">
                  已参考 {result.ragChunksUsed} 个 RAG 切片
                </span>
              </div>

              {suggestions.length > 0 && (
                <div className="refactor-suggestions-box">
                  <div className="panel-section-header" style={{ marginBottom: 6 }}>
                    <span>双链关联建议 ({suggestions.filter((s) => s.applied).length}/{suggestions.length})</span>
                  </div>
                  <div className="refactor-suggestions-list">
                    {suggestions.map((s) => (
                      <label
                        key={s.id}
                        className="refactor-suggestion-item"
                        style={{ opacity: s.applied ? 1 : 0.55 }}
                      >
                        <input
                          type="checkbox"
                          checked={s.applied}
                          disabled={result.mode !== 'link-only'}
                          onChange={() => toggleSuggestion(s.id)}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span className="badge-count">L{s.line}</span>
                            <code style={{ fontSize: 11.5 }}>{s.phrase}</code>
                            <span>→</span>
                            <strong style={{ color: 'var(--accent-text)', fontSize: 12 }}>
                              {s.replacement}
                            </strong>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                            {s.reason}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="refactor-diff-box">
                <div className="panel-section-header" style={{ marginBottom: 6 }}>
                  <span>变更预览 (Diff)</span>
                  <span>{hasChanges ? '有待应用更改' : '内容无变化'}</span>
                </div>
                <div className="diff-view">
                  {diffLines.map((line, idx) => (
                    <div key={idx} className={`diff-line diff-line-${line.type}`}>
                      <span className="diff-gutter">
                        {line.type === 'added'
                          ? '+'
                          : line.type === 'removed'
                            ? '-'
                            : ' '}
                      </span>
                      <span className="diff-text">{line.text || ' '}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="refactor-modal-footer">
          <button className="pill-btn" onClick={onClose}>
            取消
          </button>
          <button
            className="pill-btn"
            style={{
              background: hasChanges ? 'var(--accent)' : undefined,
              borderColor: hasChanges ? 'var(--accent)' : undefined,
              color: hasChanges ? '#ffffff' : undefined,
            }}
            disabled={!hasChanges}
            onClick={() => {
              onApplyRefactor(
                previewContent || result!.refactoredContent,
                suggestions.filter((s) => s.applied).length
              );
              onClose();
            }}
          >
            <Check size={13} />
            应用到当前笔记
          </button>
        </div>
      </div>
    </div>
  );
};
