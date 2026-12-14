import React from 'react';
import type { TypstCheckResult } from '../../shared/types';

interface StatusBarProps {
  vaultName: string;
  activeRelPath: string | null;
  backlinkCount: number;
  outlinkCount: number;
  cursorLine: number;
  cursorCol: number;
  charCount: number;
  typstStatus: TypstCheckResult | null;
  compiling: boolean;
  snippetCount?: number;
  onToggleDiagnostics?: () => void;
  onOpenSnippetsReference?: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  vaultName,
  activeRelPath,
  backlinkCount,
  outlinkCount,
  cursorLine,
  cursorCol,
  charCount,
  typstStatus,
  compiling,
  snippetCount = 0,
  onToggleDiagnostics,
  onOpenSnippetsReference,
}) => {
  return (
    <footer className="statusbar">
      <div className="statusbar-group">
        <span>Vault: {vaultName || '未打开'}</span>
        {activeRelPath && (
          <>
            <span>反向链接: {backlinkCount}</span>
            <span>出链: {outlinkCount}</span>
          </>
        )}
      </div>

      <div className="statusbar-group">
        {activeRelPath && (
          <>
            <span>
              Ln {cursorLine}, Col {cursorCol}
            </span>
            <span>{charCount} 字符</span>
            {snippetCount > 0 && (
              <span
                onClick={onOpenSnippetsReference}
                title="点击查看全部补全规则"
                style={{
                  cursor: onOpenSnippetsReference ? 'pointer' : 'default',
                }}
              >
                Snippets: {snippetCount}
              </span>
            )}
          </>
        )}
        <span
          onClick={onToggleDiagnostics}
          title="点击查看或隐藏 Typst 编译诊断"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            cursor: onToggleDiagnostics ? 'pointer' : 'default',
          }}
        >
          <span
            className="status-dot"
            style={{
              background: compiling
                ? 'var(--warning)'
                : typstStatus?.available
                  ? 'var(--success)'
                  : 'var(--text-faint)',
            }}
          />
          {compiling
            ? 'Typst 编译中'
            : typstStatus?.available
              ? typstStatus.version
              : 'Typst 未就绪'}
        </span>
      </div>
    </footer>
  );
};
