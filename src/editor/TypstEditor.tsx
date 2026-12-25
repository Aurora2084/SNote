import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Database,
  ExternalLink,
  ImagePlus,
  Link2,
  PenTool,
  Plus,
  Scissors,
  Sigma,
  Sparkles,
  ClipboardPaste,
} from 'lucide-react';
import { autocompletion, snippet } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { linter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { isCursorInTypstMath, type ParsedHsnips } from '../../shared/hsnips';
import type { NoteRecord, TypstDiagnostic } from '../../shared/types';
import { extractWikilinks } from '../../shared/wikilink';
import {
  createHsnipsCompletionSource,
  createHsnipsExtension,
} from './hsnipsExtension';
import { typstLanguage } from './typstLanguage';
import {
  createWikilinkCompletionSource,
  createWikilinkExtension,
} from './wikilinkExtension';

export interface JumpTarget {
  line: number;
  col?: number;
  seq: number;
}

export interface InsertTextRequest {
  text: string;
  mathText?: string;
  markupText?: string;
  cmSnippet?: string;
  cursorOffsetFromEnd?: number;
  seq: number;
}

interface TypstEditorProps {
  relPath: string;
  value: string;
  theme: 'dark' | 'light';
  fontSize: number;
  allRelPaths: string[];
  notesMap: Record<string, NoteRecord>;
  diagnostics: TypstDiagnostic[];
  jumpTarget: JumpTarget | null;
  insertRequest?: InsertTextRequest | null;
  snippetsEnabled?: boolean;
  parsedHsnips?: ParsedHsnips | null;
  onChange: (nextValue: string) => void;
  onCursorChange: (line: number, col: number) => void;
  onNavigateLink: (target: string, heading: string | null) => void;
  onCreateSketchAndInsert?: () => void;
  onSearchInRag?: (query: string) => void;
  onOpenRefactorModal?: () => void;
  onPasteImage?: (payload: {
    dataUrl: string;
    mimeType: string;
    suggestedName: string;
    from: number;
    to: number;
  }) => void;
  onTriggerClipboardImagePaste?: (range: { from: number; to: number }) => void;
}

function createThemeExtension(theme: 'dark' | 'light', fontSize: number) {
  const isDark = theme === 'dark';

  const editorTheme = EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-normal)',
        fontSize: `${fontSize}px`,
      },
      '.cm-scroller': {
        fontFamily:
          'var(--font-editor)',
        lineHeight: '1.68',
        overflow: 'auto',
      },
      '.cm-content': {
        padding: '24px 36px 80px 28px',
        caretColor: 'var(--accent)',
        maxWidth: '860px',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-faint)',
        border: 'none',
        paddingLeft: '8px',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent',
        color: 'var(--text-muted)',
      },
      '.cm-activeLine': {
        backgroundColor: isDark
          ? 'rgba(255, 255, 255, 0.03)'
          : 'rgba(0, 0, 0, 0.025)',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
        backgroundColor: isDark
          ? 'rgba(59, 130, 246, 0.26)'
          : 'rgba(37, 99, 235, 0.14)',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--accent)',
        borderLeftWidth: '2px',
      },
      '.cm-tooltip.cm-tooltip-autocomplete': {
        backgroundColor: 'var(--bg-secondary)',
        border: '1px solid var(--border-color)',
        borderRadius: '6px',
        boxShadow: 'var(--shadow-lg)',
        color: 'var(--text-normal)',
        padding: '4px',
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'var(--accent)',
        color: '#ffffff',
        borderRadius: '4px',
      },
    },
    { dark: isDark }
  );

  const highlightStyle = HighlightStyle.define([
    {
      tag: tags.heading,
      color: isDark ? '#f8fafc' : '#0f172a',
      fontWeight: '700',
    },
    { tag: tags.keyword, color: isDark ? '#60a5fa' : '#2563eb' },
    { tag: tags.function(tags.variableName), color: isDark ? '#38bdf8' : '#0284c7' },
    { tag: tags.string, color: isDark ? '#4ade80' : '#15803d' },
    { tag: tags.number, color: isDark ? '#fbbf24' : '#d97706' },
    { tag: tags.comment, color: isDark ? '#64748b' : '#94a3b8', fontStyle: 'italic' },
    { tag: tags.monospace, color: isDark ? '#38bdf8' : '#0369a1' },
    { tag: tags.atom, color: isDark ? '#fbbf24' : '#b45309' },
    { tag: tags.strong, fontWeight: '700' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.labelName, color: isDark ? '#f87171' : '#dc2626' },
    { tag: tags.link, color: isDark ? '#60a5fa' : '#2563eb' },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
}

export const TypstEditor: React.FC<TypstEditorProps> = ({
  relPath,
  value,
  theme,
  fontSize,
  allRelPaths,
  notesMap,
  diagnostics,
  jumpTarget,
  insertRequest,
  snippetsEnabled = true,
  parsedHsnips = null,
  onChange,
  onCursorChange,
  onNavigateLink,
  onCreateSketchAndInsert,
  onSearchInRag,
  onOpenRefactorModal,
  onPasteImage,
  onTriggerClipboardImagePaste,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartment = useRef(new Compartment()).current;

  interface EditorContextMenuState {
    x: number;
    y: number;
    from: number;
    to: number;
    selectedText: string;
    linkUnderCursor: { target: string; heading: string | null } | null;
  }

  const [ctxMenu, setCtxMenu] = useState<EditorContextMenuState | null>(null);
  const [linkPickerMode, setLinkPickerMode] = useState<'insert' | 'alias' | null>(null);
  const [linkQuery, setLinkQuery] = useState('');

  useEffect(() => {
    const close = () => {
      setCtxMenu(null);
      setLinkPickerMode(null);
      setLinkQuery('');
    };
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
    };
  }, []);

  const latestPropsRef = useRef({
    relPath,
    allRelPaths,
    notesMap,
    snippetsEnabled,
    parsedHsnips,
    onChange,
    onCursorChange,
    onNavigateLink,
    onPasteImage,
  });
  latestPropsRef.current = {
    relPath,
    allRelPaths,
    notesMap,
    snippetsEnabled,
    parsedHsnips,
    onChange,
    onCursorChange,
    onNavigateLink,
    onPasteImage,
  };

  const suppressExternalSyncRef = useRef(false);

  // Initialize EditorView once
  useEffect(() => {
    if (!containerRef.current) return;

    const wikilinkConfig = {
      getCurrentRelPath: () => latestPropsRef.current.relPath,
      getAllRelPaths: () => latestPropsRef.current.allRelPaths,
      getNotesMap: () => latestPropsRef.current.notesMap,
      onNavigateLink: (target: string, heading: string | null) =>
        latestPropsRef.current.onNavigateLink(target, heading),
    };
    const hsnipsConfig = {
      getEnabled: () => latestPropsRef.current.snippetsEnabled,
      getParsedHsnips: () => latestPropsRef.current.parsedHsnips,
    };

    const wikilinkExts = createWikilinkExtension(wikilinkConfig);
    const hsnipsExts = createHsnipsExtension(hsnipsConfig);
    const unifiedAutocompletion = autocompletion({
      override: [
        createWikilinkCompletionSource(wikilinkConfig),
        createHsnipsCompletionSource(hsnipsConfig),
      ],
      activateOnTyping: true,
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        highlightSelectionMatches(),
        EditorView.lineWrapping,
        typstLanguage,
        ...wikilinkExts,
        ...hsnipsExts,
        unifiedAutocompletion,
        linter(null),
        placeholder('开始撰写 Typst 笔记… 输入 [[ 建立双向链接，输入 $...$ 编写数学公式'),
        keymap.of([
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        themeCompartment.of(createThemeExtension(theme, fontSize)),
        EditorView.domEventHandlers({
          paste(event, view) {
            const dt = event.clipboardData;
            const handler = latestPropsRef.current.onPasteImage;
            if (!dt || !handler) return false;
            const plain = dt.getData('text/plain');
            if (plain && plain.trim().length > 0) return false;

            let imageFile: File | null = null;
            if (dt.items) {
              for (const item of Array.from(dt.items)) {
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                  imageFile = item.getAsFile();
                  if (imageFile) break;
                }
              }
            }
            if (!imageFile && dt.files) {
              for (const file of Array.from(dt.files)) {
                if (file.type.startsWith('image/')) {
                  imageFile = file;
                  break;
                }
              }
            }
            if (!imageFile) return false;

            event.preventDefault();
            const sel = view.state.selection.main;
            const mimeType = imageFile.type || 'image/png';
            const suggestedName = imageFile.name || '';
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') {
                handler({
                  dataUrl: reader.result,
                  mimeType,
                  suggestedName,
                  from: sel.from,
                  to: sel.to,
                });
              }
            };
            reader.readAsDataURL(imageFile);
            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !suppressExternalSyncRef.current) {
            latestPropsRef.current.onChange(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const lineObj = update.state.doc.lineAt(head);
            latestPropsRef.current.onCursorChange(
              lineObj.number,
              head - lineObj.from + 1
            );
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Sync theme & fontSize
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.reconfigure(createThemeExtension(theme, fontSize)),
    });
  }, [theme, fontSize]);

  // Sync external document changes (switching notes, link insertion, rename)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      suppressExternalSyncRef.current = true;
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
      suppressExternalSyncRef.current = false;
    }
  }, [value, relPath]);

  // Update Typst diagnostics
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc;
    const cmDiags: Diagnostic[] = [];

    for (const d of diagnostics) {
      const lineNum = Math.min(Math.max(1, d.line), doc.lines);
      const line = doc.line(lineNum);
      const colOffset = Math.min(Math.max(0, d.col - 1), line.length);
      const from = line.from + colOffset;
      const to = Math.min(line.to, Math.max(from + 1, from + 8));
      cmDiags.push({
        from: Math.min(from, doc.length),
        to: Math.min(to, doc.length),
        severity: d.severity,
        message: d.message,
      });
    }

    view.dispatch(setDiagnostics(view.state, cmDiags));
  }, [diagnostics]);

  // Jump to line/col
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !jumpTarget) return;
    const doc = view.state.doc;
    const lineNum = Math.min(Math.max(1, jumpTarget.line), doc.lines);
    const line = doc.line(lineNum);
    const colOffset = jumpTarget.col
      ? Math.min(Math.max(0, jumpTarget.col - 1), line.length)
      : 0;
    const pos = line.from + colOffset;

    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    });
    view.focus();
  }, [jumpTarget]);

  // External text insertion (e.g. from Sketch, RAG, Symbol picker, or Completion Rules)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !insertRequest) return;
    const sel = view.state.selection.main;
    if (insertRequest.cmSnippet !== undefined) {
      snippet(insertRequest.cmSnippet)(view, null, sel.from, sel.to);
      view.focus();
      return;
    }

    let textToInsert = insertRequest.text;
    if (
      insertRequest.mathText !== undefined &&
      insertRequest.markupText !== undefined
    ) {
      const { inMath } = isCursorInTypstMath(
        view.state.doc.toString(),
        sel.from
      );
      textToInsert = inMath ? insertRequest.mathText : insertRequest.markupText;
    }

    const insertEnd = sel.from + textToInsert.length;
    const cursorPos = Math.max(
      sel.from,
      insertEnd - (insertRequest.cursorOffsetFromEnd ?? 0)
    );
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: textToInsert },
      selection: { anchor: cursorPos },
      effects: EditorView.scrollIntoView(cursorPos, { y: 'center' }),
    });
    view.focus();
  }, [insertRequest]);

  const replaceRange = (
    from: number,
    to: number,
    insert: string,
    cursorOffsetFromEnd = 0
  ) => {
    const view = viewRef.current;
    if (!view) return;
    const endPos = from + insert.length;
    const anchor = Math.max(from, endPos - cursorOffsetFromEnd);
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor },
    });
    view.focus();
    setCtxMenu(null);
    setLinkPickerMode(null);
    setLinkQuery('');
  };

  const noteChoices = useMemo(() => {
    const list = Object.values(notesMap);
    const nameCounts = new Map<string, number>();
    for (const n of list) {
      const k = n.name.toLowerCase();
      nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
    }
    const q = linkQuery.trim().toLowerCase();
    return list
      .filter((n) => {
        if (!q) return true;
        return (
          n.name.toLowerCase().includes(q) ||
          n.id.toLowerCase().includes(q) ||
          n.title.toLowerCase().includes(q)
        );
      })
      .map((n) => ({
        note: n,
        target:
          (nameCounts.get(n.name.toLowerCase()) ?? 0) <= 1 ? n.name : n.id,
      }))
      .slice(0, 12);
  }, [notesMap, linkQuery]);

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const view = viewRef.current;
    if (!view) return;
    e.preventDefault();

    const sel = view.state.selection.main;
    let from = sel.from;
    let to = sel.to;

    if (from === to) {
      const clickedPos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (clickedPos !== null) {
        from = clickedPos;
        to = clickedPos;
        view.dispatch({ selection: { anchor: clickedPos } });
      }
    }

    const selectedText = view.state.doc.sliceString(from, to);
    const fullText = view.state.doc.toString();
    const links = extractWikilinks(fullText);
    const hitLink = links.find((l) => from >= l.start && from <= l.end);

    const clampedX = Math.min(e.clientX, window.innerWidth - 270);
    const clampedY = Math.min(e.clientY, window.innerHeight - 360);

    setCtxMenu({
      x: Math.max(8, clampedX),
      y: Math.max(8, clampedY),
      from,
      to,
      selectedText,
      linkUnderCursor: hitLink
        ? { target: hitLink.target, heading: hitLink.heading }
        : null,
    });
    setLinkPickerMode(null);
    setLinkQuery(selectedText.trim());
  };

  return (
    <div
      className="typst-editor-host"
      ref={containerRef}
      data-testid="typst-editor"
      onContextMenu={handleContextMenu}
    >
      {ctxMenu && (
        <div
          className="context-menu editor-context-menu"
          style={{ top: ctxMenu.y, left: ctxMenu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.linkUnderCursor && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  const hit = ctxMenu.linkUnderCursor!;
                  setCtxMenu(null);
                  onNavigateLink(hit.target, hit.heading);
                }}
              >
                <ExternalLink size={13} />
                打开双链「{ctxMenu.linkUnderCursor.target}」
              </button>
              <div className="context-menu-sep" />
            </>
          )}

          {ctxMenu.selectedText.trim().length > 0 && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  const clean = ctxMenu.selectedText.trim();
                  replaceRange(ctxMenu.from, ctxMenu.to, `[[${clean}]]`);
                }}
              >
                <Link2 size={13} />
                转为双链 [[{ctxMenu.selectedText.trim().slice(0, 18)}]]
              </button>

              <button
                className="context-menu-item"
                onClick={() => {
                  const clean = ctxMenu.selectedText.trim();
                  replaceRange(ctxMenu.from, ctxMenu.to, `[[${clean}]]`);
                  onNavigateLink(clean, null);
                }}
              >
                <Plus size={13} />
                转为双链并打开 / 新建
              </button>

              <button
                className="context-menu-item"
                onClick={() =>
                  setLinkPickerMode((m) => (m === 'alias' ? null : 'alias'))
                }
              >
                <Link2 size={13} />
                关联到已有笔记 [[笔记|选中文本]]
              </button>

              {onSearchInRag && (
                <button
                  className="context-menu-item"
                  onClick={() => {
                    const q = ctxMenu.selectedText.trim();
                    setCtxMenu(null);
                    onSearchInRag(q);
                  }}
                >
                  <Database size={13} />
                  在双链 RAG 中检索选中内容
                </button>
              )}

              <div className="context-menu-sep" />
            </>
          )}

          <button
            className="context-menu-item"
            onClick={() =>
              setLinkPickerMode((m) => (m === 'insert' ? null : 'insert'))
            }
          >
            <Link2 size={13} />
            快捷插入双链…
          </button>

          <button
            className="context-menu-item"
            onClick={() => replaceRange(ctxMenu.from, ctxMenu.to, '[[]]', 2)}
          >
            <Plus size={13} />
            插入空双链 [[]]
          </button>

          {linkPickerMode && (
            <div className="editor-ctx-picker">
              <input
                className="search-input"
                style={{ height: 26, fontSize: 12 }}
                autoFocus
                placeholder="筛选笔记名…"
                value={linkQuery}
                onChange={(e) => setLinkQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setLinkPickerMode(null);
                  } else if (e.key === 'Enter' && noteChoices.length > 0) {
                    e.preventDefault();
                    const chosen = noteChoices[0];
                    const snippet =
                      linkPickerMode === 'alias' && ctxMenu.selectedText.trim()
                        ? `[[${chosen.target}|${ctxMenu.selectedText.trim()}]]`
                        : `[[${chosen.target}]]`;
                    replaceRange(ctxMenu.from, ctxMenu.to, snippet);
                  }
                }}
              />
              <div className="editor-ctx-picker-list">
                {noteChoices.length === 0 ? (
                  <div style={{ padding: 6, fontSize: 11.5, color: 'var(--text-faint)' }}>
                    无匹配笔记
                  </div>
                ) : (
                  noteChoices.map(({ note, target }) => (
                    <button
                      key={note.relPath}
                      className="context-menu-item"
                      style={{ padding: '4px 8px', fontSize: 12 }}
                      onClick={() => {
                        const snippet =
                          linkPickerMode === 'alias' && ctxMenu.selectedText.trim()
                            ? `[[${target}|${ctxMenu.selectedText.trim()}]]`
                            : `[[${target}]]`;
                        replaceRange(ctxMenu.from, ctxMenu.to, snippet);
                      }}
                    >
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {note.name}
                      </span>
                      <span style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                        {note.id}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {onCreateSketchAndInsert && (
            <button
              className="context-menu-item"
              onClick={() => {
                setCtxMenu(null);
                onCreateSketchAndInsert();
              }}
            >
              <PenTool size={13} />
              新建并插入手绘草稿
            </button>
          )}

          {onOpenRefactorModal && (
            <button
              className="context-menu-item"
              onClick={() => {
                setCtxMenu(null);
                onOpenRefactorModal();
              }}
            >
              <Sparkles size={13} />
              AI 读取 RAG 重构并关联双链
            </button>
          )}

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => {
              const inner = ctxMenu.selectedText.trim();
              replaceRange(
                ctxMenu.from,
                ctxMenu.to,
                inner ? `$${inner}$` : '$$',
                inner ? 0 : 1
              );
            }}
          >
            <Sigma size={13} />
            插入行内公式 $...$
          </button>

          <button
            className="context-menu-item"
            onClick={() => {
              const inner = ctxMenu.selectedText.trim();
              replaceRange(
                ctxMenu.from,
                ctxMenu.to,
                inner ? `$ ${inner} $` : '$  $',
                inner ? 0 : 2
              );
            }}
          >
            <Sigma size={13} />
            插入块级公式 $ ... $
          </button>

          <div className="context-menu-sep" />

          {ctxMenu.selectedText.length > 0 && (
            <>
              <button
                className="context-menu-item"
                onClick={() => {
                  void navigator.clipboard.writeText(ctxMenu.selectedText);
                  setCtxMenu(null);
                }}
              >
                <Copy size={13} />
                复制
              </button>
              <button
                className="context-menu-item"
                onClick={() => {
                  void navigator.clipboard.writeText(ctxMenu.selectedText);
                  replaceRange(ctxMenu.from, ctxMenu.to, '');
                }}
              >
                <Scissors size={13} />
                剪切
              </button>
            </>
          )}

          <button
            className="context-menu-item"
            onClick={() => {
              const range = { from: ctxMenu.from, to: ctxMenu.to };
              void navigator.clipboard.readText().then((clip) => {
                if (clip) {
                  replaceRange(range.from, range.to, clip);
                } else if (onTriggerClipboardImagePaste) {
                  setCtxMenu(null);
                  onTriggerClipboardImagePaste(range);
                }
              });
            }}
          >
            <ClipboardPaste size={13} />
            粘贴
          </button>

          {onTriggerClipboardImagePaste && (
            <button
              className="context-menu-item"
              onClick={() => {
                const range = { from: ctxMenu.from, to: ctxMenu.to };
                setCtxMenu(null);
                onTriggerClipboardImagePaste(range);
              }}
            >
              <ImagePlus size={13} />
              粘贴剪切板图片…
            </button>
          )}
        </div>
      )}
    </div>
  );
};
