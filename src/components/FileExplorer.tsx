import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitFork,
  Minimize2,
  PenTool,
  Pencil,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import type {
  BacklinkOccurrence,
  FileTreeNode,
  NoteRecord,
  RagStats,
} from '../../shared/types';
import { getBaseNameNoExt } from '../../shared/wikilink';

interface FileExplorerProps {
  vaultName: string;
  tree: FileTreeNode[];
  notesMap: Record<string, NoteRecord>;
  backlinksMap: Record<string, BacklinkOccurrence[]>;
  ragStats: RagStats | null;
  activeRelPath: string | null;
  onOpenNote: (relPath: string) => void;
  onOpenPdf: (relPath: string) => void;
  onOpenSketch: (relPath: string) => void;
  onOpenCifFile: (relPath: string) => void;
  onOpenIpynbFile: (relPath: string) => void;
  onOpenServices: () => void;
  onCreateNote: (parentFolder?: string) => void;
  onCreateFolder: (parentFolder?: string) => void;
  onCreateSketch: () => void;
  onOpenDailyNote: () => void;
  onOpenExternalPdf: () => void;
  onOpenGraph: () => void;
  onSelectVault: () => void;
  onOpenRagPane: () => void;
  onRenameEntry: (oldRelPath: string, newName: string) => void;
  onDeleteEntry: (relPath: string, isFolder: boolean) => void;
  onDuplicateNote: (relPath: string) => void;
  onRevealEntry: (relPath: string) => void;
  onRefresh: () => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  node: FileTreeNode;
}

export const FileExplorer: React.FC<FileExplorerProps> = ({
  vaultName,
  tree,
  notesMap,
  backlinksMap,
  ragStats,
  activeRelPath,
  onOpenNote,
  onOpenPdf,
  onOpenSketch,
  onOpenCifFile,
  onOpenIpynbFile,
  onOpenServices,
  onCreateNote,
  onCreateFolder,
  onCreateSketch,
  onOpenDailyNote,
  onOpenExternalPdf,
  onOpenGraph,
  onSelectVault,
  onOpenRagPane,
  onRenameEntry,
  onDeleteEntry,
  onDuplicateNote,
  onRevealEntry,
  onRefresh,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    window.addEventListener('click', closeMenu);
    window.addEventListener('blur', closeMenu);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('blur', closeMenu);
    };
  }, []);

  const { sketchNodes, pdfNodes } = useMemo(() => {
    const sketches: FileTreeNode[] = [];
    const pdfs: FileTreeNode[] = [];
    const walk = (nodes: FileTreeNode[]) => {
      for (const n of nodes) {
        if (n.type === 'folder' && n.children) {
          walk(n.children);
        } else if (n.fileKind === 'sketch') {
          sketches.push(n);
        } else if (n.fileKind === 'pdf') {
          pdfs.push(n);
        }
      }
    };
    walk(tree);
    return { sketchNodes: sketches, pdfNodes: pdfs };
  }, [tree]);

  const toggleFolder = (relPath: string) => {
    setExpanded((prev) => ({
      ...prev,
      [relPath]: prev[relPath] === undefined ? false : !prev[relPath],
    }));
  };

  const isFolderOpen = (relPath: string) => expanded[relPath] !== false;

  const startRename = (node: FileTreeNode) => {
    setRenamingPath(node.relPath);
    if (node.type === 'file') {
      if (node.fileKind === 'pdf') {
        setRenameValue(node.name.replace(/\.pdf$/i, ''));
      } else if (node.fileKind === 'sketch') {
        setRenameValue(node.name.replace(/\.sketch\.json$/i, ''));
      } else {
        setRenameValue(getBaseNameNoExt(node.relPath));
      }
    } else {
      setRenameValue(node.name);
    }
  };

  const commitRename = (node: FileTreeNode) => {
    const trimmed = renameValue.trim();
    setRenamingPath(null);
    if (!trimmed) return;

    const parent = node.relPath.includes('/')
      ? node.relPath.slice(0, node.relPath.lastIndexOf('/'))
      : '';
    let nextRelPath = parent ? `${parent}/${trimmed}` : trimmed;
    if (node.type === 'file' && node.fileKind === 'pdf' && !/\.pdf$/i.test(nextRelPath)) {
      nextRelPath = `${nextRelPath}.pdf`;
    } else if (
      node.type === 'file' &&
      node.fileKind === 'sketch' &&
      !/\.sketch\.json$/i.test(nextRelPath)
    ) {
      nextRelPath = `${nextRelPath.replace(/\.json$/i, '')}.sketch.json`;
    }
    const oldCompare =
      node.type === 'file' && node.fileKind !== 'pdf' && node.fileKind !== 'sketch'
        ? node.relPath.replace(/\.typ$/i, '')
        : node.relPath;
    if (nextRelPath !== oldCompare) {
      onRenameEntry(node.relPath, nextRelPath);
    }
  };

  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    const walk = (nodes: FileTreeNode[]) => {
      for (const n of nodes) {
        if (n.type === 'folder') {
          next[n.relPath] = false;
          if (n.children) walk(n.children);
        }
      }
    };
    walk(tree);
    setExpanded(next);
  };

  const renderNodes = (nodes: FileTreeNode[], depth: number) => {
    return nodes.map((node) => {
      const paddingLeft = 6 + depth * 13;
      const isActive = node.type === 'file' && node.relPath === activeRelPath;
      const isEditing = renamingPath === node.relPath;

      if (node.type === 'folder') {
        const open = isFolderOpen(node.relPath);
        return (
          <div key={node.relPath}>
            <div
              className="tree-row"
              style={{ paddingLeft }}
              onClick={() => toggleFolder(node.relPath)}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, node });
              }}
            >
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {open ? (
                <FolderOpen size={13} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
              ) : (
                <Folder size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
              )}
              {isEditing ? (
                <input
                  className="tree-rename-input"
                  value={renameValue}
                  autoFocus
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => commitRename(node)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename(node);
                    if (e.key === 'Escape') setRenamingPath(null);
                  }}
                />
              ) : (
                <span className="tree-label">{node.name}</span>
              )}
            </div>
            {open && node.children && renderNodes(node.children, depth + 1)}
          </div>
        );
      }

      const isPdf = node.fileKind === 'pdf';
      const isSketch = node.fileKind === 'sketch';
      const isCif = node.fileKind === 'cif';
      const isIpynb = node.fileKind === 'ipynb';
      const displayName = isPdf
        ? node.name.replace(/\.pdf$/i, '')
        : isSketch
          ? node.name.replace(/\.sketch\.json$/i, '')
          : isCif
            ? node.name.replace(/\.cif$/i, '')
            : isIpynb
              ? node.name.replace(/\.ipynb$/i, '')
              : getBaseNameNoExt(node.relPath);

      const noteRec =
        !isPdf && !isSketch && !isCif && !isIpynb
          ? notesMap[node.relPath]
          : undefined;
      const linkCount = noteRec
        ? noteRec.outgoingLinks.length + (backlinksMap[node.relPath]?.length ?? 0)
        : 0;

      return (
        <div
          key={node.relPath}
          className={`tree-row ${isActive ? 'active' : ''}`}
          style={{ paddingLeft: paddingLeft + 12 }}
          onClick={() =>
            isPdf
              ? onOpenPdf(node.relPath)
              : isSketch
                ? onOpenSketch(node.relPath)
                : isCif
                  ? onOpenCifFile(node.relPath)
                  : isIpynb
                    ? onOpenIpynbFile(node.relPath)
                    : onOpenNote(node.relPath)
          }
          onDoubleClick={() => startRename(node)}
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenu({ x: e.clientX, y: e.clientY, node });
          }}
          title={node.relPath}
        >
          {isPdf ? (
            <BookOpen size={13} style={{ flexShrink: 0, color: 'var(--amber)' }} />
          ) : isSketch ? (
            <PenTool size={13} style={{ flexShrink: 0, color: 'var(--success)' }} />
          ) : isCif || isIpynb ? (
            <Server size={13} style={{ flexShrink: 0, color: 'var(--accent-text)' }} />
          ) : (
            <FileText size={13} style={{ flexShrink: 0, opacity: 0.72 }} />
          )}
          {isEditing ? (
            <input
              className="tree-rename-input"
              value={renameValue}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={() => commitRename(node)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(node);
                if (e.key === 'Escape') setRenamingPath(null);
              }}
            />
          ) : (
            <>
              <span className="tree-label">{displayName}</span>
              {isPdf ? (
                <span className="tree-badge-pdf">PDF</span>
              ) : isSketch ? (
                <span className="tree-badge-sketch">SVG</span>
              ) : isCif ? (
                <span className="tree-badge-cif">CIF</span>
              ) : isIpynb ? (
                <span className="tree-badge-cif">IPYNB</span>
              ) : linkCount > 0 ? (
                <span className="tree-link-count">[{linkCount}]</span>
              ) : null}
            </>
          )}
        </div>
      );
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="explorer-quickbar" title={vaultName}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            className="icon-btn icon-btn-sm"
            title="新建笔记 (Ctrl+N)"
            onClick={() => onCreateNote()}
          >
            <FilePlus2 size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="新建文件夹"
            onClick={() => onCreateFolder()}
          >
            <FolderPlus size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="今日日记 (Daily Note)"
            onClick={onOpenDailyNote}
          >
            <Calendar size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="新建手绘草稿"
            onClick={onCreateSketch}
          >
            <PenTool size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="打开 PDF 文件"
            onClick={onOpenExternalPdf}
          >
            <BookOpen size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="全局关系图谱 (Ctrl+G)"
            onClick={onOpenGraph}
          >
            <GitFork size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="本地端口服务工作台 (CIF 晶体查看器 / Jupyter)"
            onClick={onOpenServices}
          >
            <Server size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            className="icon-btn icon-btn-sm"
            title="切换 Vault 目录"
            onClick={onSelectVault}
          >
            <FolderOpen size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="全部折叠"
            onClick={collapseAll}
          >
            <Minimize2 size={13} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="刷新目录"
            onClick={onRefresh}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="sidebar-content">
        <div className="explorer-section-header">
          <span>VAULT / FILES</span>
          <span>{Object.keys(notesMap).length}</span>
        </div>

        <div className="tree-list">
          {tree.length === 0 ? (
            <div className="empty-state" style={{ fontSize: 12 }}>
              当前笔记库暂无文件
            </div>
          ) : (
            renderNodes(tree, 0)
          )}
        </div>

        {sketchNodes.length > 0 && (
          <>
            <div
              className="explorer-section-header"
              style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}
            >
              <span>SKETCHES</span>
              <button
                className="icon-btn icon-btn-sm"
                style={{ width: 18, height: 18 }}
                title="新建手绘草稿"
                onClick={onCreateSketch}
              >
                <ArrowRight size={11} />
              </button>
            </div>
            <div className="tree-list">
              {sketchNodes.map((sn) => (
                <div
                  key={`q-${sn.relPath}`}
                  className={`tree-row ${sn.relPath === activeRelPath ? 'active' : ''}`}
                  style={{ paddingLeft: 10 }}
                  onClick={() => onOpenSketch(sn.relPath)}
                >
                  <PenTool size={12} style={{ color: 'var(--success)', flexShrink: 0 }} />
                  <span className="tree-label">
                    {sn.name.replace(/\.sketch\.json$/i, '')}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

        {pdfNodes.length > 0 && (
          <>
            <div
              className="explorer-section-header"
              style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}
            >
              <span>PDFS</span>
              <button
                className="icon-btn icon-btn-sm"
                style={{ width: 18, height: 18 }}
                title="打开外部 PDF"
                onClick={onOpenExternalPdf}
              >
                <ArrowRight size={11} />
              </button>
            </div>
            <div className="tree-list">
              {pdfNodes.map((pn) => (
                <div
                  key={`q-${pn.relPath}`}
                  className={`tree-row ${pn.relPath === activeRelPath ? 'active' : ''}`}
                  style={{ paddingLeft: 10 }}
                  onClick={() => onOpenPdf(pn.relPath)}
                >
                  <BookOpen size={12} style={{ color: 'var(--amber)', flexShrink: 0 }} />
                  <span className="tree-label">{pn.name}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div
        className="sidebar-rag-footer"
        onClick={onOpenRagPane}
        title="点击打开双链 RAG 知识库"
      >
        <span>
          RAG index: {ragStats ? `${ragStats.chunkCount} chunks` : '—'}
        </span>
        <span style={{ color: 'var(--success)' }}>
          • Sync: {ragStats?.updatedAt ? 'OK' : 'READY'}
        </span>
      </div>

      {contextMenu && (
        <div
          className="context-menu"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.node.type === 'folder' && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  const folder = contextMenu.node.relPath;
                  setContextMenu(null);
                  onCreateNote(folder);
                }}
              >
                <FilePlus2 size={13} />
                在此新建笔记
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  const folder = contextMenu.node.relPath;
                  setContextMenu(null);
                  onCreateFolder(folder);
                }}
              >
                <FolderPlus size={13} />
                在此新建文件夹
              </button>
              <div className="context-menu-sep" />
            </>
          )}

          <button
            className="context-menu-item"
            onClick={() => {
              const target = contextMenu.node;
              setContextMenu(null);
              startRename(target);
            }}
          >
            <Pencil size={13} />
            重命名
          </button>

          {contextMenu.node.type === 'file' &&
            contextMenu.node.fileKind !== 'pdf' &&
            contextMenu.node.fileKind !== 'sketch' && (
              <button
                className="context-menu-item"
                onClick={() => {
                  const rel = contextMenu.node.relPath;
                  setContextMenu(null);
                  onDuplicateNote(rel);
                }}
              >
                <Copy size={13} />
                创建副本
              </button>
            )}

          <button
            className="context-menu-item"
            onClick={() => {
              const rel = contextMenu.node.relPath;
              setContextMenu(null);
              onRevealEntry(rel);
            }}
          >
            <FolderOpen size={13} />
            在文件管理器中显示
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item danger"
            onClick={() => {
              const target = contextMenu.node;
              setContextMenu(null);
              onDeleteEntry(target.relPath, target.type === 'folder');
            }}
          >
            <Trash2 size={13} />
            删除
          </button>
        </div>
      )}
    </div>
  );
};
