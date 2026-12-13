import React, { useEffect, useMemo, useState } from 'react';
import { FilePlus2, FileText } from 'lucide-react';
import type { NoteRecord } from '../../shared/types';

interface QuickSwitcherProps {
  open: boolean;
  notes: NoteRecord[];
  onClose: () => void;
  onSelectNote: (relPath: string) => void;
  onCreateNote: (nameOrPath: string) => void;
}

export const QuickSwitcher: React.FC<QuickSwitcherProps> = ({
  open,
  notes,
  onClose,
  onSelectNote,
  onCreateNote,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [open]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [...notes].sort((a, b) => b.mtime - a.mtime);
    }
    return notes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.id.toLowerCase().includes(q) ||
        n.title.toLowerCase().includes(q)
    );
  }, [notes, query]);

  const trimmed = query.trim();
  const hasExactMatch =
    trimmed.length > 0 &&
    notes.some(
      (n) =>
        n.name.toLowerCase() === trimmed.toLowerCase() ||
        n.id.toLowerCase() === trimmed.toLowerCase()
    );

  const showCreateOption = trimmed.length > 0 && !hasExactMatch;
  const totalItems = matches.length + (showCreateOption ? 1 : 0);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const activateIndex = (idx: number) => {
    if (idx < matches.length) {
      onSelectNote(matches[idx].relPath);
      onClose();
    } else if (showCreateOption) {
      onCreateNote(trimmed);
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <input
          className="switcher-input"
          autoFocus
          placeholder="输入笔记名称或路径以打开或创建…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              onClose();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (totalItems > 0) {
                setSelectedIndex((i) => (i + 1) % totalItems);
              }
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (totalItems > 0) {
                setSelectedIndex((i) => (i - 1 + totalItems) % totalItems);
              }
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (totalItems > 0) {
                activateIndex(selectedIndex);
              }
            }
          }}
        />

        <div className="switcher-list">
          {matches.map((n, idx) => (
            <div
              key={n.relPath}
              className={`switcher-item ${idx === selectedIndex ? 'selected' : ''}`}
              onClick={() => activateIndex(idx)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileText size={14} style={{ color: 'var(--accent-text)' }} />
                <div>
                  <div style={{ fontWeight: 600, color: 'var(--text-bright)' }}>
                    {n.name}
                  </div>
                  {n.title !== n.name && (
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {n.title}
                    </div>
                  )}
                </div>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>
                {n.relPath}
              </span>
            </div>
          ))}

          {showCreateOption && (
            <div
              className={`switcher-item ${
                selectedIndex === matches.length ? 'selected' : ''
              }`}
              onClick={() => activateIndex(matches.length)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FilePlus2 size={14} style={{ color: 'var(--success)' }} />
                <span>
                  新建笔记：<strong>{trimmed}.typ</strong>
                </span>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>
                Enter 创建
              </span>
            </div>
          )}

          {totalItems === 0 && (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>
              当前笔记库为空，输入名称按 Enter 创建新笔记
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
