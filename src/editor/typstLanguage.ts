import { StreamLanguage } from '@codemirror/language';

interface TypstStreamState {
  blockCommentDepth: number;
  inMath: boolean;
  inRawFence: boolean;
  fenceTicks: number;
}

const TYPST_KEYWORDS = new Set([
  'let',
  'set',
  'show',
  'import',
  'include',
  'if',
  'else',
  'for',
  'while',
  'in',
  'not',
  'and',
  'or',
  'return',
  'break',
  'continue',
  'as',
  'none',
  'auto',
  'true',
  'false',
]);

export const typstLanguage = StreamLanguage.define<TypstStreamState>({
  name: 'typst',
  startState: () => ({
    blockCommentDepth: 0,
    inMath: false,
    inRawFence: false,
    fenceTicks: 0,
  }),
  token(stream, state) {
    // Nested block comments
    if (state.blockCommentDepth > 0) {
      while (!stream.eol()) {
        if (stream.match('/*')) {
          state.blockCommentDepth++;
        } else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else {
          stream.next();
        }
      }
      return 'comment';
    }

    // Fenced raw block
    if (state.inRawFence) {
      const closing = '`'.repeat(state.fenceTicks);
      if (stream.sol() && stream.match(new RegExp(`^\\s*${closing}`))) {
        state.inRawFence = false;
        state.fenceTicks = 0;
        return 'monospace';
      }
      stream.skipToEnd();
      return 'monospace';
    }

    // Line start constructs
    if (stream.sol()) {
      // Heading: = Heading
      if (stream.match(/^\s*=+\s+.*/)) {
        return 'heading';
      }
      // Fenced raw block start: ```lang
      const fenceMatch = stream.match(/^\s*(`{3,})[^`]*$/);
      if (fenceMatch && Array.isArray(fenceMatch)) {
        state.inRawFence = true;
        state.fenceTicks = fenceMatch[1].length;
        return 'monospace';
      }
    }

    // Comments
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match('/*')) {
      state.blockCommentDepth = 1;
      return 'comment';
    }

    // Escaped chars
    if (stream.match(/\\./)) {
      return 'escape';
    }

    // Math toggle
    if (stream.peek() === '$') {
      stream.next();
      state.inMath = !state.inMath;
      return 'atom';
    }
    if (state.inMath) {
      if (stream.match(/"([^"\\]|\\.)*"/)) return 'string';
      if (stream.match(/\d+(\.\d+)?/)) return 'number';
      if (stream.match(/[A-Za-z_][A-Za-z0-9_.]*/)) return 'variableName';
      stream.next();
      return 'atom';
    }

    // Inline raw code
    if (stream.match(/`[^`\r\n]+`/)) {
      return 'monospace';
    }

    // Strings
    if (stream.match(/"([^"\\]|\\.)*"/)) {
      return 'string';
    }

    // Labels <label> and references @ref
    if (stream.match(/<[A-Za-z0-9_:-]+>/)) {
      return 'labelName';
    }
    if (stream.match(/@[A-Za-z0-9_:-]+/)) {
      return 'link';
    }

    // Typst code expressions starting with #
    if (stream.match(/#[A-Za-z_][A-Za-z0-9_-]*/)) {
      const word = stream.current().slice(1);
      return TYPST_KEYWORDS.has(word) ? 'keyword' : 'function';
    }

    // Standalone keywords inside code
    if (stream.match(/[A-Za-z_][A-Za-z0-9_-]*/)) {
      if (TYPST_KEYWORDS.has(stream.current())) {
        return 'keyword';
      }
      return null;
    }

    // Numbers with optional Typst units
    if (stream.match(/\d+(\.\d+)?(pt|mm|cm|in|em|fr|%|deg|rad)?/)) {
      return 'number';
    }

    // Bold / Italic markers
    if (stream.match(/\*[^*\r\n]+\*/)) {
      return 'strong';
    }
    if (stream.match(/_[^_\r\n]+_/)) {
      return 'emphasis';
    }

    // Bullet / numbered list markers at start of line
    if (stream.sol() && stream.match(/^\s*([-+]|\d+\.)\s+/)) {
      return 'list';
    }

    stream.next();
    return null;
  },
});
