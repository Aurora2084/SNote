import React, { useEffect, useState } from 'react';
import { FileText, Search } from 'lucide-react';
import type { SearchResult } from '../../shared/types';

interface SearchPaneProps {
  onOpenNoteAtLine: (relPath: string, line: number, col?: number) => void;
}

export const SearchPane: React.FC<SearchPaneProps> = ({ onOpenNoteAtLine }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      setSearching(true);
      window.snoteAPI
        .searchVault(trimmed)
        .then((res) => setResults(res))
        .finally(() => setSearching(false));
    }, 180);

    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="search-box-wrap">
        <div style={{ position: 'relative' }}>
          <input
            className="search-input"
            placeholder="全文检索笔记内容或标题…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ paddingLeft: 28 }}
          />
          <Search
            size={13}
            style={{
              position: 'absolute',
              left: 9,
              top: 8.5,
              color: 'var(--text-faint)',
            }}
          />
        </div>
      </div>

      <div className="sidebar-content" style={{ padding: 8 }}>
        {!query.trim() ? (
          <div className="empty-state" style={{ fontSize: 12 }}>
            输入关键词检索整个 Typst 笔记库
          </div>
        ) : searching ? (
          <div className="empty-state" style={{ fontSize: 12 }}>
            搜索中…
          </div>
        ) : results.length === 0 ? (
          <div className="empty-state" style={{ fontSize: 12 }}>
            没有匹配的结果
          </div>
        ) : (
          results.map((item) => (
            <div key={item.relPath} className="mention-card">
              <div
                className="mention-source"
                onClick={() => onOpenNoteAtLine(item.relPath, 1, 1)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <FileText size={13} />
                  {item.name}
                </span>
                <span className="badge-count">{item.matches.length}</span>
              </div>
              {item.matches.map((m, idx) => (
                <div
                  key={`${m.line}:${m.col}:${idx}`}
                  className="mention-snippet"
                  onClick={() => onOpenNoteAtLine(item.relPath, m.line, m.col)}
                >
                  <span style={{ color: 'var(--text-faint)', marginRight: 6 }}>
                    L{m.line}
                  </span>
                  {m.text}
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
