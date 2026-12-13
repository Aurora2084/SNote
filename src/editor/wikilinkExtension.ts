import type {
  Completion,
  CompletionContext,
  CompletionSource,
} from '@codemirror/autocomplete';
import { type Extension, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import type { NoteRecord } from '../../shared/types';
import { extractWikilinks, resolveWikilinkTarget } from '../../shared/wikilink';

export interface WikilinkExtensionConfig {
  getCurrentRelPath: () => string;
  getAllRelPaths: () => string[];
  getNotesMap: () => Record<string, NoteRecord>;
  onNavigateLink: (target: string, heading: string | null) => void;
}

const bracketMark = Decoration.mark({ class: 'cm-wikilink-brackets' });
const resolvedMark = Decoration.mark({ class: 'cm-wikilink-resolved' });
const unresolvedMark = Decoration.mark({ class: 'cm-wikilink-unresolved' });

function buildWikilinkDecorations(
  view: EditorView,
  config: WikilinkExtensionConfig
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const text = view.state.doc.toString();
  const fromRelPath = config.getCurrentRelPath();
  const allRelPaths = config.getAllRelPaths();
  const matches = extractWikilinks(text);

  for (const m of matches) {
    const resolved = resolveWikilinkTarget(m.target, fromRelPath, allRelPaths);
    const innerClass = resolved ? resolvedMark : unresolvedMark;

    // Opening [[
    builder.add(m.start, m.start + 2, bracketMark);
    // Inner content
    if (m.end - 2 > m.start + 2) {
      builder.add(m.start + 2, m.end - 2, innerClass);
    }
    // Closing ]]
    builder.add(m.end - 2, m.end, bracketMark);
  }

  return builder.finish();
}

export function createWikilinkCompletionSource(
  config: WikilinkExtensionConfig
): CompletionSource {
  return (context: CompletionContext) => {
    const before = context.matchBefore(/\[\[[^\[\]\r\n]*/);
    if (!before) return null;

    const rawAfterBrackets = before.text.slice(2);
    // Don't complete inside alias part after `|`
    if (rawAfterBrackets.includes('|')) return null;

    const hashIdx = rawAfterBrackets.indexOf('#');
    const query = (
      hashIdx >= 0 ? rawAfterBrackets.slice(0, hashIdx) : rawAfterBrackets
    )
      .trim()
      .toLowerCase();

    const notes = Object.values(config.getNotesMap());
    // Count duplicate basenames so we insert disambiguated id if needed
    const nameCounts = new Map<string, number>();
    for (const n of notes) {
      const k = n.name.toLowerCase();
      nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
    }

    const nextTwoChars = context.state.doc.sliceString(
      context.pos,
      context.pos + 2
    );
    const hasClosing = nextTwoChars === ']]';

    const options: Completion[] = notes
      .filter((n) => {
        if (!query) return true;
        return (
          n.name.toLowerCase().includes(query) ||
          n.id.toLowerCase().includes(query) ||
          n.title.toLowerCase().includes(query)
        );
      })
      .map((n) => {
        const isUniqueName = (nameCounts.get(n.name.toLowerCase()) ?? 0) <= 1;
        const insertTarget = isUniqueName ? n.name : n.id;
        return {
          label: n.name,
          detail: n.id !== n.name ? n.id : n.title !== n.name ? n.title : undefined,
          type: 'text',
          apply: hasClosing ? insertTarget : `${insertTarget}]]`,
        };
      });

    return {
      from: before.from + 2,
      options,
      validFor: /^[^\[\]|#\r\n]*$/,
    };
  };
}

export function createWikilinkExtension(
  config: WikilinkExtensionConfig
): Extension[] {
  const decoratorPlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildWikilinkDecorations(view, config);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildWikilinkDecorations(update.view, config);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );

  const clickHandler = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) {
        return false;
      }
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return false;
      const text = view.state.doc.toString();
      const matches = extractWikilinks(text);
      const hit = matches.find((m) => pos >= m.start && pos <= m.end);
      if (!hit) return false;

      event.preventDefault();
      config.onNavigateLink(hit.target, hit.heading);
      return true;
    },
  });

  return [decoratorPlugin, clickHandler];
}
