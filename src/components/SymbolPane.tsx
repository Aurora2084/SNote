import React, { useDeferredValue, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Copy, X } from 'lucide-react';
import {
  SYMBOL_CATEGORIES,
  searchTypstSymbols,
  type SymbolCategoryId,
  type TypstSymbolEntry,
} from '../../shared/typstSymbols';

export type SymbolInsertMode = 'smart' | 'math' | 'markup' | 'unicode';

interface SymbolPaneProps {
  variant?: 'sidebar' | 'page';
  hasActiveNote: boolean;
  snippetsEnabled?: boolean;
  snippetCount?: number;
  onInsertSymbol: (symbol: TypstSymbolEntry, mode: SymbolInsertMode) => void;
  onCopyText: (text: string, label: string) => void;
  onOpenSnippetsReference?: () => void;
  onToggleSnippetsEnabled?: (next: boolean) => void;
}

const SHORT_CATEGORY_LABELS: Partial<Record<SymbolCategoryId, string>> = {
  logic: 'Logic',
  calculus: 'Calculus',
  letters: 'Letters',
  accents: 'Accents',
  punctuation: 'Punct',
  shapes: 'Shapes',
};

const INSERT_MODE_OPTIONS: Array<{
  id: SymbolInsertMode;
  label: string;
  title: string;
}> = [
  {
    id: 'smart',
    label: '智能',
    title: '数学公式 $...$ 内插入短名，正文内插入 #sym.xxx',
  },
  { id: 'math', label: '数学名', title: '始终插入数学模式符号名（如 alpha）' },
  { id: 'markup', label: '#sym', title: '始终插入 #sym.xxx' },
  { id: 'unicode', label: '字符', title: '直接插入 Unicode 字符' },
];

export const SymbolPane: React.FC<SymbolPaneProps> = ({
  variant = 'sidebar',
  hasActiveNote,
  snippetsEnabled = true,
  snippetCount = 0,
  onInsertSymbol,
  onCopyText,
  onOpenSnippetsReference,
  onToggleSnippetsEnabled,
}) => {
  const isPage = variant === 'page';
  const [symbolExpanded, setSymbolExpanded] = useState(true);
  const [toolExpanded, setToolExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [selectedCategory, setSelectedCategory] = useState<
    SymbolCategoryId | 'all'
  >('all');
  const [showDetails, setShowDetails] = useState(false);
  const [insertMode, setInsertMode] = useState<SymbolInsertMode>('smart');
  const [hoveredSymbol, setHoveredSymbol] = useState<TypstSymbolEntry | null>(
    null
  );

  const filtered = useMemo(
    () => searchTypstSymbols(deferredQuery, selectedCategory),
    [deferredQuery, selectedCategory]
  );

  const grouped = useMemo(() => {
    const byCat = new Map<SymbolCategoryId, TypstSymbolEntry[]>();
    for (const sym of filtered) {
      const arr = byCat.get(sym.category) ?? [];
      arr.push(sym);
      byCat.set(sym.category, arr);
    }
    return SYMBOL_CATEGORIES.map((meta) => ({
      meta,
      items: byCat.get(meta.id) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [filtered]);

  const renderControlsCard = () => (
    <div className={isPage ? 'symbol-page-toolbar' : 'symbol-controls-card'}>
      <div className="symbol-search-wrap">
        <input
          className="symbol-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search symbols..."
          aria-label="Search symbols"
        />
        {query && (
          <button
            className="symbol-search-clear"
            type="button"
            title="清空搜索"
            onClick={() => setQuery('')}
          >
            <X size={12} />
          </button>
        )}
      </div>

      <div className="symbol-details-row">
        <button
          type="button"
          role="switch"
          aria-checked={showDetails}
          className={`symbol-switch ${showDetails ? 'on' : ''}`}
          onClick={() => setShowDetails((v) => !v)}
          title="切换详细名称与代码视图"
        >
          <span className="symbol-switch-knob" />
        </button>
        <span
          className="symbol-details-label"
          onClick={() => setShowDetails((v) => !v)}
        >
          Details
        </span>

        {isPage && (
          <div
            className="segmented"
            style={{ marginLeft: 'auto' }}
            title="点击符号时的插入格式"
          >
            {INSERT_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`segmented-btn ${insertMode === opt.id ? 'active' : ''}`}
                title={opt.title}
                onClick={() => setInsertMode(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="symbol-cat-chips">
        <button
          type="button"
          className={`symbol-cat-chip ${selectedCategory === 'all' ? 'active' : ''}`}
          onClick={() => setSelectedCategory('all')}
        >
          All
        </button>
        {SYMBOL_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className={`symbol-cat-chip ${selectedCategory === cat.id ? 'active' : ''}`}
            onClick={() => setSelectedCategory(cat.id)}
            title={`${cat.title} · ${cat.zhTitle}`}
          >
            {SHORT_CATEGORY_LABELS[cat.id] ?? cat.title}
          </button>
        ))}
      </div>
    </div>
  );

  const renderSymbolCatalog = () => (
    <div className={`symbol-scroll-area ${isPage ? 'is-page' : ''}`}>
      {grouped.length === 0 ? (
        <div className="symbol-empty">未找到匹配的 Typst 符号</div>
      ) : (
        grouped.map(({ meta, items }) => (
          <section key={meta.id} className="symbol-group">
            <div className="symbol-group-header">
              <span className="symbol-group-title">{meta.title}</span>
              {(showDetails || isPage) && (
                <span className="symbol-group-sub">
                  {meta.zhTitle} · {items.length}
                </span>
              )}
            </div>

            {!showDetails ? (
              <div className={`symbol-grid ${isPage ? 'is-page' : ''}`}>
                {items.map((sym) => (
                  <button
                    key={sym.name}
                    type="button"
                    className="symbol-tile"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertSymbol(sym, insertMode)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onCopyText(sym.markupCode, sym.markupCode);
                    }}
                    onMouseEnter={() => setHoveredSymbol(sym)}
                    onFocus={() => setHoveredSymbol(sym)}
                    title={`${sym.markupCode} (${sym.codepoint})${sym.shorthand ? ` · 简写 ${sym.shorthand}` : ''}`}
                  >
                    {sym.displayLabel ? (
                      <span className="symbol-tile-label">
                        {sym.displayLabel}
                      </span>
                    ) : (
                      <span className="symbol-tile-glyph">{sym.value}</span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className={`symbol-detail-list ${isPage ? 'is-page' : ''}`}>
                {items.map((sym) => (
                  <div
                    key={sym.name}
                    className="symbol-detail-row"
                    role="button"
                    tabIndex={0}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertSymbol(sym, insertMode)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onInsertSymbol(sym, insertMode);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onCopyText(sym.markupCode, sym.markupCode);
                    }}
                    onMouseEnter={() => setHoveredSymbol(sym)}
                  >
                    <div className="symbol-detail-preview">
                      {sym.displayLabel ? (
                        <span className="symbol-tile-label">
                          {sym.displayLabel}
                        </span>
                      ) : (
                        <span className="symbol-tile-glyph">{sym.value}</span>
                      )}
                    </div>
                    <div className="symbol-detail-info">
                      <div className="symbol-detail-name-line">
                        <span className="symbol-detail-name">{sym.name}</span>
                        {sym.shorthand && (
                          <span className="symbol-shorthand-badge">
                            {sym.shorthand}
                          </span>
                        )}
                      </div>
                      <div className="symbol-detail-meta">
                        <span>{sym.markupCode}</span>
                        <span>{sym.codepoint}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      title={`复制 ${sym.markupCode}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCopyText(sym.markupCode, sym.markupCode);
                      }}
                    >
                      <Copy size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        ))
      )}
    </div>
  );

  const renderPreviewFooter = () => (
    <div className="symbol-preview-bar">
      {hoveredSymbol ? (
        <>
          <span className="symbol-preview-glyph">
            {hoveredSymbol.displayLabel || hoveredSymbol.value}
          </span>
          <div className="symbol-preview-text">
            <div className="symbol-preview-code">
              <code>{hoveredSymbol.markupCode}</code>
              {hoveredSymbol.shorthand && (
                <span className="symbol-shorthand-badge">
                  {hoveredSymbol.shorthand}
                </span>
              )}
            </div>
            <div className="symbol-preview-hint">
              {hoveredSymbol.codepoint} ·{' '}
              {hasActiveNote ? '点击插入 / 右键复制' : '点击复制代码'}
            </div>
          </div>
        </>
      ) : (
        <div className="symbol-preview-hint">
          {hasActiveNote
            ? '点击符号插入到当前光标，右键复制 #sym 代码'
            : '共 ' + filtered.length + ' 个符号 · 点击可复制代码'}
        </div>
      )}
    </div>
  );

  if (isPage) {
    return (
      <div className="symbol-page-root">
        {renderControlsCard()}
        {renderSymbolCatalog()}
        {renderPreviewFooter()}
      </div>
    );
  }

  return (
    <div className="symbol-pane">
      <button
        type="button"
        className="symbol-accordion-header"
        onClick={() => setSymbolExpanded((v) => !v)}
        aria-expanded={symbolExpanded}
      >
        {symbolExpanded ? (
          <ChevronDown size={14} />
        ) : (
          <ChevronRight size={14} />
        )}
        <span>Symbol</span>
        <span className="symbol-header-count">{filtered.length}</span>
      </button>

      {symbolExpanded && (
        <div className="symbol-section-body">
          {renderControlsCard()}
          {renderSymbolCatalog()}
          {renderPreviewFooter()}
        </div>
      )}

      <div className="symbol-tool-section">
        <button
          type="button"
          className="symbol-accordion-header symbol-tool-header"
          onClick={() => setToolExpanded((v) => !v)}
          aria-expanded={toolExpanded}
        >
          {toolExpanded ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )}
          <span>Tool</span>
        </button>

        {toolExpanded && (
          <div className="symbol-tool-body">
            <div className="symbol-tool-group">
              <div className="symbol-tool-label">符号插入模式</div>
              <div className="segmented" style={{ width: '100%' }}>
                {INSERT_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`segmented-btn ${insertMode === opt.id ? 'active' : ''}`}
                    style={{ flex: 1, justifyContent: 'center', padding: '0 4px' }}
                    title={opt.title}
                    onClick={() => setInsertMode(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {onToggleSnippetsEnabled && (
              <label className="symbol-tool-check">
                <input
                  type="checkbox"
                  checked={snippetsEnabled}
                  onChange={(e) => onToggleSnippetsEnabled(e.target.checked)}
                />
                <span>启用 HyperSnips 自动补全 ({snippetCount})</span>
              </label>
            )}

            {onOpenSnippetsReference && (
              <button
                type="button"
                className="pill-btn"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={onOpenSnippetsReference}
              >
                <BookOpen size={12} />
                查看全部补全规则
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
