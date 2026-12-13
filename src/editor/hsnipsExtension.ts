import {
  clearSnippet,
  hasNextSnippetField,
  hasPrevSnippetField,
  nextSnippetField,
  prevSnippetField,
  snippet,
  type Completion,
  type CompletionContext,
  type CompletionSource,
} from '@codemirror/autocomplete';
import { Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap, type ViewUpdate } from '@codemirror/view';
import {
  evaluateHsnipMatch,
  findMatchingHsnip,
  isCursorInTypstMath,
  type ParsedHsnips,
} from '../../shared/hsnips';

export interface HsnipsExtensionConfig {
  getEnabled: () => boolean;
  getParsedHsnips: () => ParsedHsnips | null;
}

export function createHsnipsCompletionSource(
  config: HsnipsExtensionConfig
): CompletionSource {
  return (context: CompletionContext) => {
    if (!config.getEnabled()) return null;
    const parsed = config.getParsedHsnips();
    if (!parsed || parsed.snippets.length === 0) return null;

    // Don't interfere with wikilink [[... completion
    const wikiBefore = context.matchBefore(/\[\[[^\[\]\r\n]*/);
    if (wikiBefore) return null;

    const wordBefore = context.matchBefore(/\\?[A-Za-z0-9_@]+/);
    if (!wordBefore || wordBefore.text.length < 2) return null;

    const doc = context.state.doc.toString();
    const { inMath, inIgnored } = isCursorInTypstMath(doc, context.pos);
    if (inIgnored) return null;

    const prefix = wordBefore.text.toLowerCase();
    const options: Completion[] = [];
    const seenLabels = new Set<string>();

    for (const snip of parsed.snippets) {
      if (snip.isRegex) continue;
      if (snip.flags.mathOnly && !inMath) continue;
      if (snip.flags.textOnly && inMath) continue;
      if (!snip.trigger.toLowerCase().startsWith(prefix)) continue;
      if (seenLabels.has(snip.trigger)) continue;
      seenLabels.add(snip.trigger);

      const cmTemplate = evaluateHsnipMatch(
        snip,
        [snip.trigger],
        parsed.globalCode,
        ''
      );

      options.push({
        label: snip.trigger,
        detail: `${snip.description || 'Typst snippet'} ${snip.flags.auto ? '[A]' : '[Tab]'}`,
        type: 'keyword',
        apply: snippet(cmTemplate),
      });

      if (options.length >= 20) break;
    }

    if (options.length === 0) return null;
    return {
      from: wordBefore.from,
      options,
    };
  };
}

export function createHsnipsExtension(
  config: HsnipsExtensionConfig
): Extension[] {
  let lastVisualSelection: { text: string; at: number } | null = null;
  let applyingSnippet = false;

  const getVisualText = (): string => {
    if (!lastVisualSelection) return '';
    if (Date.now() - lastVisualSelection.at > 2500) {
      lastVisualSelection = null;
      return '';
    }
    const txt = lastVisualSelection.text;
    lastVisualSelection = null;
    return txt;
  };

  const applyExpansion = (
    view: EditorView,
    cmTemplate: string,
    from: number,
    to: number
  ) => {
    applyingSnippet = true;
    try {
      snippet(cmTemplate)(view, null, from, to);
    } finally {
      applyingSnippet = false;
    }
  };

  const autoExpandListener = EditorView.updateListener.of(
    (update: ViewUpdate) => {
      if (!config.getEnabled() || applyingSnippet || !update.docChanged) {
        return;
      }

      const isUserType = update.transactions.some((tr) =>
        tr.isUserEvent('input.type')
      );
      if (!isUserType) return;

      // Capture replaced selection for ${VISUAL} (e.g. selecting `a + b` and typing `//`)
      for (const tr of update.transactions) {
        if (!tr.isUserEvent('input.type')) continue;
        const prevSel = tr.startState.selection.main;
        if (prevSel.from !== prevSel.to) {
          const selected = tr.startState.doc.sliceString(prevSel.from, prevSel.to);
          if (selected.length > 0 && selected.length <= 400) {
            lastVisualSelection = { text: selected, at: Date.now() };
          }
        }
      }

      const sel = update.state.selection.main;
      if (!sel.empty) return;

      const parsed = config.getParsedHsnips();
      if (!parsed) return;

      const doc = update.state.doc.toString();
      const pos = sel.head;
      const match = findMatchingHsnip(parsed, doc, pos, 'auto');
      if (!match) return;

      const visual =
        match.snippet.body.includes('${VISUAL}') ? getVisualText() : '';
      const cmTemplate = evaluateHsnipMatch(
        match.snippet,
        match.match,
        parsed.globalCode,
        visual
      );

      queueMicrotask(() => {
        if (update.view.state.doc.toString() !== doc) return;
        const curSel = update.view.state.selection.main;
        if (!curSel.empty || curSel.head !== pos) return;
        applyExpansion(update.view, cmTemplate, match.from, match.to);
      });
    }
  );

  const hsnipsKeymap = Prec.highest(
    keymap.of([
      {
        key: 'Tab',
        run(view) {
          if (hasNextSnippetField(view.state)) {
            return nextSnippetField(view);
          }

          if (!config.getEnabled()) return false;
          const parsed = config.getParsedHsnips();
          if (!parsed) return false;

          const sel = view.state.selection.main;
          if (!sel.empty) return false;

          const doc = view.state.doc.toString();
          const match = findMatchingHsnip(parsed, doc, sel.head, 'manual');
          if (!match) return false;

          const visual =
            match.snippet.body.includes('${VISUAL}') ? getVisualText() : '';
          const cmTemplate = evaluateHsnipMatch(
            match.snippet,
            match.match,
            parsed.globalCode,
            visual
          );
          applyExpansion(view, cmTemplate, match.from, match.to);
          return true;
        },
      },
      {
        key: 'Shift-Tab',
        run(view) {
          if (hasPrevSnippetField(view.state)) {
            return prevSnippetField(view);
          }
          return false;
        },
      },
      {
        key: 'Escape',
        run(view) {
          if (
            hasNextSnippetField(view.state) ||
            hasPrevSnippetField(view.state)
          ) {
            return clearSnippet(view);
          }
          return false;
        },
      },
    ])
  );

  return [autoExpandListener, hsnipsKeymap];
}
