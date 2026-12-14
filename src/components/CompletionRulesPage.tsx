import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  ArrowRight,
  Copy,
  CornerDownLeft,
  FolderOpen,
  RefreshCw,
  Search,
  Sigma,
  Sparkles,
  X,
} from 'lucide-react';
import {
  describeHsnipFlags,
  getHsnipSections,
  type ParsedHsnip,
  type ParsedHsnips,
} from '../../shared/hsnips';
import { TYPST_SYMBOLS, type TypstSymbolEntry } from '../../shared/typstSymbols';
import { SymbolPane, type SymbolInsertMode } from './SymbolPane';

interface CompletionRulesPageProps {
  parsedHsnips: ParsedHsnips | null;
  hsnipsSourceInfo: { path: string; isBundled: boolean } | null;
  snippetsEnabled: boolean;
  hasActiveOrLastNote: boolean;
  onToggleSnippetsEnabled: (next: boolean) => void;
  onReloadHsnips: (customPath?: string) => Promise<void>;
  onSelectHsnipsFile: () => Promise<void>;
  onInsertRule: (snip: ParsedHsnip) => void;
  onInsertSymbol: (symbol: TypstSymbolEntry, mode: SymbolInsertMode) => void;
  onCopyText: (text: string, label: string) => void;
  onOpenSymbolSidebar: () => void;
}

type TriggerModeFilter = 'all' | 'auto' | 'manual';
type ScopeFilter = 'all' | 'math' | 'text';
type KindFilter = 'all' | 'static' | 'regex';

const FLAG_LEGENDS = [
  { code: 'A', desc: '自动展开（无需 Tab）' },
  { code: 'm', desc: '仅 $...$ 数学模式内' },
  { code: 'i', desc: '词内可触发' },
  { code: 'w', desc: '词边界触发' },
  { code: 'b', desc: '行首触发' },
  { code: '$1 / $0', desc: 'Tab 跳转占位符' },
  { code: '${VISUAL}', desc: '选中文本包装' },
];

export const CompletionRulesPage: React.FC<CompletionRulesPageProps> = ({
  parsedHsnips,
  hsnipsSourceInfo,
  snippetsEnabled,
  hasActiveOrLastNote,
  onToggleSnippetsEnabled,
  onReloadHsnips,
  onSelectHsnipsFile,
  onInsertRule,
  onInsertSymbol,
  onCopyText,
  onOpenSymbolSidebar,
}) => {
  const [pageMode, setPageMode] = useState<'rules' | 'symbols'>('rules');
  const [selectedSection, setSelectedSection] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [triggerFilter, setTriggerFilter] = useState<TriggerModeFilter>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [reloading, setReloading] = useState(false);

  const totalCount = parsedHsnips?.snippets.length ?? 0;
  const sections = useMemo(
    () => getHsnipSections(parsedHsnips),
    [parsedHsnips]
  );

  // Restore authoring order within sections so rules stay logically grouped
  const orderedSnippets = useMemo(() => {
    if (!parsedHsnips) return [];
    return [...parsedHsnips.snippets].sort((a, b) => a.order - b.order);
  }, [parsedHsnips]);

  const filteredSnippets = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return orderedSnippets.filter((snip) => {
      if (selectedSection !== 'ALL' && snip.section !== selectedSection) {
        return false;
      }
      if (triggerFilter === 'auto' && !snip.flags.auto) return false;
      if (triggerFilter === 'manual' && snip.flags.auto) return false;
      if (scopeFilter === 'math' && !snip.flags.mathOnly) return false;
      if (scopeFilter === 'text' && snip.flags.mathOnly) return false;
      if (kindFilter === 'static' && snip.isRegex) return false;
      if (kindFilter === 'regex' && !snip.isRegex) return false;

      if (!q) return true;
      const hay = [
        snip.trigger,
        snip.description,
        snip.body,
        snip.section,
        snip.subsection,
        snip.flagStr,
      ]
        .join('\n')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    orderedSnippets,
    selectedSection,
    triggerFilter,
    scopeFilter,
    kindFilter,
    deferredQuery,
  ]);

  // Group filtered snippets by section -> subsection preserving authoring order
  const groupedSections = useMemo(() => {
    const secOrder = new Map<string, number>();
    sections.forEach((s, idx) => secOrder.set(s.name, idx));

    const secMap = new Map<
      string,
      Array<{ subsection: string; items: ParsedHsnip[] }>
    >();

    for (const snip of filteredSnippets) {
      const secName = snip.section || '未分组';
      let subGroups = secMap.get(secName);
      if (!subGroups) {
        subGroups = [];
        secMap.set(secName, subGroups);
      }
      const subName = snip.subsection || '';
      const lastSub = subGroups[subGroups.length - 1];
      if (lastSub && lastSub.subsection === subName) {
        lastSub.items.push(snip);
      } else {
        const existingSub = subGroups.find((g) => g.subsection === subName);
        if (existingSub) {
          existingSub.items.push(snip);
        } else {
          subGroups.push({ subsection: subName, items: [snip] });
        }
      }
    }

    return Array.from(secMap.entries()).sort(
      (a, b) => (secOrder.get(a[0]) ?? 999) - (secOrder.get(b[0]) ?? 999)
    );
  }, [filteredSnippets, sections]);

  const sourceBasename = hsnipsSourceInfo?.path
    ? hsnipsSourceInfo.path.replace(/\\/g, '/').split('/').pop() ??
      hsnipsSourceInfo.path
    : '未加载';

  const handleReload = async () => {
    setReloading(true);
    try {
      await onReloadHsnips();
    } finally {
      setReloading(false);
    }
  };

  return (
    <div className="rules-page">
      <header className="rules-header">
        <div className="rules-header-left">
          <div className="rules-title-row">
            <Sparkles size={16} style={{ color: 'var(--accent)' }} />
            <h1 className="rules-title">补全规则与符号参考</h1>
            <span className="rules-source-pill" title={hsnipsSourceInfo?.path}>
              {sourceBasename} · {totalCount} 条规则
            </span>
          </div>
          <div className="rules-subtitle">
            查看 HyperSnips 自动展开与 Tab 触发规则，或浏览 Typst 内置符号表并一键插入编辑器
          </div>
        </div>

        <div className="rules-header-actions">
          <div className="segmented" title="切换查看补全规则或 Typst 符号库">
            <button
              type="button"
              className={`segmented-btn ${pageMode === 'rules' ? 'active' : ''}`}
              onClick={() => setPageMode('rules')}
            >
              补全规则 ({totalCount})
            </button>
            <button
              type="button"
              className={`segmented-btn ${pageMode === 'symbols' ? 'active' : ''}`}
              onClick={() => setPageMode('symbols')}
            >
              Typst 符号库 ({TYPST_SYMBOLS.length})
            </button>
          </div>

          <button
            type="button"
            className={`pill-btn ${snippetsEnabled ? 'active' : ''}`}
            onClick={() => onToggleSnippetsEnabled(!snippetsEnabled)}
            title="点击切换 HyperSnips 代码片段补全开关"
          >
            {snippetsEnabled ? '补全已启用' : '补全已停用'}
          </button>

          <button
            type="button"
            className="pill-btn"
            onClick={() => void handleReload()}
            disabled={reloading}
            title="重新加载当前 .hsnips 规则文件"
          >
            <RefreshCw size={12} className={reloading ? 'spin-icon' : undefined} />
            重载
          </button>

          <button
            type="button"
            className="pill-btn"
            onClick={() => void onSelectHsnipsFile()}
            title="选择自定义 .hsnips 规则文件"
          >
            <FolderOpen size={12} />
            切换文件
          </button>

          <button
            type="button"
            className="pill-btn"
            onClick={onOpenSymbolSidebar}
            title="在左侧边栏打开紧凑符号面板，边写笔记边插入"
          >
            <Sigma size={12} />
            左侧符号栏
          </button>
        </div>
      </header>

      {pageMode === 'symbols' ? (
        <div className="rules-symbol-page-wrap">
          <SymbolPane
            variant="page"
            hasActiveNote={hasActiveOrLastNote}
            snippetsEnabled={snippetsEnabled}
            snippetCount={totalCount}
            onInsertSymbol={onInsertSymbol}
            onCopyText={onCopyText}
          />
        </div>
      ) : (
        <div className="rules-body">
          <aside className="rules-nav">
            <div className="rules-nav-title">规则分组</div>
            <button
              type="button"
              className={`rules-nav-item ${selectedSection === 'ALL' ? 'active' : ''}`}
              onClick={() => setSelectedSection('ALL')}
            >
              <span className="rules-nav-name">全部规则</span>
              <span className="badge-count">{totalCount}</span>
            </button>

            {sections.map((sec) => (
              <button
                key={sec.name}
                type="button"
                className={`rules-nav-item ${selectedSection === sec.name ? 'active' : ''}`}
                onClick={() => setSelectedSection(sec.name)}
                title={sec.name}
              >
                <span className="rules-nav-name">{sec.name}</span>
                <span className="badge-count">{sec.count}</span>
              </button>
            ))}
          </aside>

          <div className="rules-main">
            <div className="rules-toolbar">
              <div className="rules-search-box">
                <Search size={14} style={{ color: 'var(--text-faint)', flexShrink: 0 }} />
                <input
                  className="rules-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索触发词、描述、展开内容或正则…"
                />
                {query && (
                  <button
                    type="button"
                    className="symbol-search-clear"
                    onClick={() => setQuery('')}
                    title="清空搜索"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="rules-filter-groups">
                <div className="segmented" title="触发方式筛选">
                  <button
                    type="button"
                    className={`segmented-btn ${triggerFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setTriggerFilter('all')}
                  >
                    全部
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${triggerFilter === 'auto' ? 'active' : ''}`}
                    onClick={() => setTriggerFilter('auto')}
                  >
                    自动 (A)
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${triggerFilter === 'manual' ? 'active' : ''}`}
                    onClick={() => setTriggerFilter('manual')}
                  >
                    Tab 手动
                  </button>
                </div>

                <div className="segmented" title="生效作用域筛选">
                  <button
                    type="button"
                    className={`segmented-btn ${scopeFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setScopeFilter('all')}
                  >
                    全部作用域
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${scopeFilter === 'math' ? 'active' : ''}`}
                    onClick={() => setScopeFilter('math')}
                  >
                    数学 (m)
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${scopeFilter === 'text' ? 'active' : ''}`}
                    onClick={() => setScopeFilter('text')}
                  >
                    文本/通用
                  </button>
                </div>

                <div className="segmented" title="触发词类型筛选">
                  <button
                    type="button"
                    className={`segmented-btn ${kindFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setKindFilter('all')}
                  >
                    全部类型
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${kindFilter === 'static' ? 'active' : ''}`}
                    onClick={() => setKindFilter('static')}
                  >
                    普通
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${kindFilter === 'regex' ? 'active' : ''}`}
                    onClick={() => setKindFilter('regex')}
                  >
                    正则
                  </button>
                </div>
              </div>
            </div>

            <div className="rules-legend">
              {FLAG_LEGENDS.map((item) => (
                <span key={item.code} className="rules-legend-item">
                  <code>{item.code}</code>
                  <span>{item.desc}</span>
                </span>
              ))}
              <span className="rules-result-count">
                匹配 {filteredSnippets.length} / {totalCount} 条
              </span>
            </div>

            <div className="rules-list-scroll">
              {!parsedHsnips || totalCount === 0 ? (
                <div className="empty-state" style={{ fontSize: 13 }}>
                  暂无已加载的补全规则，请点击右上角「切换文件」加载 typst.hsnips
                </div>
              ) : groupedSections.length === 0 ? (
                <div className="empty-state" style={{ fontSize: 13 }}>
                  当前筛选条件下没有匹配的补全规则
                </div>
              ) : (
                groupedSections.map(([sectionName, subGroups]) => (
                  <section key={sectionName} className="rules-section-block">
                    <div className="rules-section-heading">
                      <span>{sectionName}</span>
                      <span className="badge-count">
                        {subGroups.reduce((acc, g) => acc + g.items.length, 0)}
                      </span>
                    </div>

                    {subGroups.map((sub) => (
                      <div key={sub.subsection || '_root'} className="rules-sub-block">
                        {sub.subsection && (
                          <div className="rules-sub-heading">{sub.subsection}</div>
                        )}

                        <div className="rules-cards">
                          {sub.items.map((snip) => {
                            const flagInfos = describeHsnipFlags(snip.flags);
                            return (
                              <div key={snip.id} className="rules-card">
                                <div className="rules-col-trigger">
                                  <div className="rules-trigger-row">
                                    <code className="rules-trigger-code">
                                      {snip.trigger}
                                    </code>
                                    {snip.isRegex && (
                                      <span className="rules-tag regex">REGEX</span>
                                    )}
                                  </div>
                                  {snip.description && (
                                    <div className="rules-desc">{snip.description}</div>
                                  )}
                                  <div className="rules-flags">
                                    {flagInfos.map((f) => (
                                      <span
                                        key={f.code}
                                        className={`rules-flag flag-${f.code}`}
                                        title={`${f.label}：${f.description}`}
                                      >
                                        {f.code}
                                      </span>
                                    ))}
                                    {!snip.flags.auto && (
                                      <span
                                        className="rules-flag flag-tab"
                                        title="需要按 Tab 键触发展开"
                                      >
                                        Tab
                                      </span>
                                    )}
                                    {snip.priority !== 0 && (
                                      <span
                                        className="rules-flag flag-prio"
                                        title={`匹配优先级 ${snip.priority}`}
                                      >
                                        P:{snip.priority}
                                      </span>
                                    )}
                                    <span className="rules-line-num">L{snip.line}</span>
                                  </div>
                                </div>

                                <div className="rules-col-arrow" aria-hidden>
                                  <ArrowRight size={13} />
                                </div>

                                <div className="rules-col-body">
                                  <pre className="rules-code">{snip.body}</pre>
                                </div>

                                <div className="rules-col-actions">
                                  <button
                                    type="button"
                                    className="mini-action-btn"
                                    title="复制触发词"
                                    onClick={() =>
                                      onCopyText(snip.trigger, `触发词 ${snip.trigger}`)
                                    }
                                  >
                                    <Copy size={11} />
                                    触发
                                  </button>
                                  <button
                                    type="button"
                                    className="mini-action-btn"
                                    title="复制展开模板"
                                    onClick={() =>
                                      onCopyText(snip.body, `${snip.trigger} 模板`)
                                    }
                                  >
                                    <Copy size={11} />
                                    模板
                                  </button>
                                  {!snip.isRegex && (
                                    <button
                                      type="button"
                                      className="mini-action-btn primary"
                                      title={
                                        hasActiveOrLastNote
                                          ? '在最近编辑的 Typst 笔记中插入此规则'
                                          : '请先打开一篇笔记（点击将复制模板）'
                                      }
                                      onClick={() => onInsertRule(snip)}
                                    >
                                      <CornerDownLeft size={11} />
                                      插入
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </section>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
