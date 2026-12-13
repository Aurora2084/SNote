import React, { useState } from 'react';
import {
  RotateCcw,
  Terminal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { TypstDiagnostic } from '../../shared/types';

interface TypstPreviewProps {
  pages: string[];
  diagnostics: TypstDiagnostic[];
  showDiagnostics: boolean;
  compiling: boolean;
  durationMs: number;
  previewMode: 'note' | 'paper';
  onToggleDiagnostics: () => void;
  onNavigateLink: (target: string, heading: string | null) => void;
  onJumpToDiagnostic: (line: number, col: number) => void;
}

export const TypstPreview: React.FC<TypstPreviewProps> = ({
  pages,
  diagnostics,
  showDiagnostics,
  compiling,
  durationMs,
  previewMode,
  onToggleDiagnostics,
  onNavigateLink,
  onJumpToDiagnostic,
}) => {
  const [zoom, setZoom] = useState(1);

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const anchor = target.closest('a');
    if (!anchor) return;

    const href =
      anchor.getAttribute('href') ||
      anchor.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
      '';
    if (!href) return;

    if (href.startsWith('snote://open')) {
      e.preventDefault();
      e.stopPropagation();
      try {
        const parsed = new URL(href);
        const linkTarget = parsed.searchParams.get('target') || '';
        const heading = parsed.searchParams.get('heading') || null;
        if (linkTarget) {
          onNavigateLink(linkTarget, heading || null);
        }
      } catch {
        // ignore malformed link
      }
      return;
    }

    if (href.startsWith('http://') || href.startsWith('https://')) {
      e.preventDefault();
      e.stopPropagation();
      void window.snoteAPI.openExternal(href);
    }
  };

  return (
    <div className="pane-preview">
      <div className="preview-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>
            {compiling
              ? 'Typst 编译中…'
              : pages.length > 0
                ? `实时预览 · ${pages.length} 页 · ${durationMs}ms`
                : '实时预览'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className={`pill-btn ${showDiagnostics ? 'active' : ''}`}
            style={{
              height: 22,
              padding: '0 7px',
              fontSize: 11,
              borderColor: showDiagnostics ? 'var(--accent)' : 'var(--border-subtle)',
              color: showDiagnostics ? 'var(--accent-text)' : 'var(--text-muted)',
            }}
            title="主动查看或隐藏 Typst 编译诊断信息"
            onClick={onToggleDiagnostics}
          >
            <Terminal size={12} />
            编译诊断
          </button>

          <button
            className="icon-btn icon-btn-sm"
            title="缩小"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
          >
            <ZoomOut size={13} />
          </button>
          <span style={{ minWidth: 42, textAlign: 'center', fontSize: 11 }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            className="icon-btn icon-btn-sm"
            title="放大"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.1).toFixed(2))))}
          >
            <ZoomIn size={13} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="重置缩放"
            onClick={() => setZoom(1)}
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <div
        className={`preview-scroll ${previewMode === 'paper' ? 'mode-paper' : ''}`}
        onClick={handleContainerClick}
      >
        {pages.length === 0 ? (
          <div className="empty-state" style={{ fontSize: 12.5 }}>
            暂无预览内容
          </div>
        ) : (
          pages.map((svgHtml, idx) => (
            <div
              key={idx}
              className="preview-page-card"
              style={{
                width: `${Math.round(zoom * 100)}%`,
                maxWidth: previewMode === 'paper' ? `${760 * zoom}px` : `${800 * zoom}px`,
              }}
              dangerouslySetInnerHTML={{ __html: svgHtml }}
            />
          ))
        )}
      </div>

      {showDiagnostics && (
        <div className="diagnostics-panel">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 6,
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                fontWeight: 600,
                color: 'var(--text-bright)',
              }}
            >
              <Terminal size={13} />
              Typst 编译诊断 ({diagnostics.length})
            </span>
            <button
              className="icon-btn icon-btn-sm"
              title="关闭诊断面板"
              onClick={onToggleDiagnostics}
            >
              <X size={13} />
            </button>
          </div>

          {diagnostics.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '4px 6px' }}>
              当前编译正常，无错误或警告。
            </div>
          ) : (
            diagnostics.map((d, idx) => (
              <div
                key={`${d.line}:${d.col}:${idx}`}
                className="diagnostic-item"
                onClick={() => onJumpToDiagnostic(d.line, d.col)}
              >
                <span className="diagnostic-loc">
                  L{d.line}:{d.col}
                </span>
                <span className="diagnostic-msg">{d.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
