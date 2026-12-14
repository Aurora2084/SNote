export interface HsnipFlags {
  auto: boolean;
  inWord: boolean;
  wordBoundary: boolean;
  beginningOfLine: boolean;
  mathOnly: boolean;
  textOnly: boolean;
}

export interface ParsedHsnip {
  id: string;
  trigger: string;
  isRegex: boolean;
  regex: RegExp | null;
  description: string;
  flags: HsnipFlags;
  flagStr: string;
  priority: number;
  body: string;
  order: number;
  section: string;
  subsection: string;
  line: number;
}

export interface ParsedHsnips {
  globalCode: string;
  snippets: ParsedHsnip[];
}

export interface HsnipMatch {
  snippet: ParsedHsnip;
  from: number;
  to: number;
  match: RegExpExecArray | string[];
}

function parseFlags(flagStr: string): HsnipFlags {
  return {
    auto: flagStr.includes('A'),
    inWord: flagStr.includes('i'),
    wordBoundary: flagStr.includes('w'),
    beginningOfLine: flagStr.includes('b'),
    mathOnly: flagStr.includes('m'),
    textOnly: flagStr.includes('M'),
  };
}

function compileEndAnchoredRegex(rawPattern: string): RegExp | null {
  let pat = rawPattern;
  // Many hsnips regexes include a trailing `$`; strip it so we anchor cleanly inside `(?:...)$`
  if (pat.endsWith('$') && !pat.endsWith('\\$')) {
    pat = pat.slice(0, -1);
  }
  try {
    return new RegExp(`(?:${pat})$`);
  } catch {
    return null;
  }
}

export function parseHsnipsFile(source: string): ParsedHsnips {
  const lines = source.split(/\r?\n/);
  const globalBlocks: string[] = [];
  const snippets: ParsedHsnip[] = [];

  let i = 0;
  let currentPriority = 0;
  let order = 0;
  let currentSection = '';
  let currentSubsection = '';
  let pastGlobal = false;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith('#')) {
      const subMatch = /^#\s*={4,}\s*(.+?)\s*={4,}\s*$/.exec(trimmed);
      if (subMatch) {
        currentSubsection = subMatch[1].trim();
      } else {
        const secMatch = /^#\s*={2,3}\s*(.+?)\s*={2,3}\s*$/.exec(trimmed);
        if (secMatch && (i > 5 || pastGlobal)) {
          currentSection = secMatch[1].trim();
          currentSubsection = '';
        }
      }
      i++;
      continue;
    }

    if (trimmed === 'global') {
      i++;
      const gLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== 'endglobal') {
        gLines.push(lines[i]);
        i++;
      }
      globalBlocks.push(gLines.join('\n'));
      pastGlobal = true;
      i++; // skip endglobal
      continue;
    }

    const prioMatch = /^priority\s+(-?\d+)\s*$/.exec(trimmed);
    if (prioMatch) {
      currentPriority = Number.parseInt(prioMatch[1], 10);
      i++;
      continue;
    }

    if (trimmed.startsWith('snippet ')) {
      const snippetLine = i + 1;
      const rest = line.slice(line.indexOf('snippet ') + 8);
      let trigger = '';
      let isRegex = false;
      let description = '';
      let flagStr = '';

      const regexHeader = /^`((?:\\`|[^`])+)`(?:\s+"([^"]*)")?(?:\s+([A-Za-z]+))?\s*$/.exec(
        rest
      );
      if (regexHeader) {
        trigger = regexHeader[1].replace(/\\`/g, '`');
        isRegex = true;
        description = regexHeader[2] ?? '';
        flagStr = regexHeader[3] ?? '';
      } else {
        const plainHeader = /^(\S+)(?:\s+"([^"]*)")?(?:\s+([A-Za-z]+))?\s*$/.exec(
          rest
        );
        if (plainHeader) {
          trigger = plainHeader[1];
          isRegex = false;
          description = plainHeader[2] ?? '';
          flagStr = plainHeader[3] ?? '';
        }
      }

      i++;
      const bodyLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== 'endsnippet') {
        bodyLines.push(lines[i]);
        i++;
      }
      i++; // skip endsnippet

      if (trigger) {
        const regex = isRegex ? compileEndAnchoredRegex(trigger) : null;
        if (!isRegex || regex) {
          snippets.push({
            id: `${order}:${trigger}`,
            trigger,
            isRegex,
            regex,
            description,
            flags: parseFlags(flagStr),
            flagStr,
            priority: currentPriority,
            body: bodyLines.join('\n'),
            order: order++,
            section: currentSection || '未分组',
            subsection: currentSubsection,
            line: snippetLine,
          });
        }
      }

      currentPriority = 0;
      continue;
    }

    i++;
  }

  // Higher priority first; within the same priority, preserve exact hsnips definition order
  snippets.sort((a, b) => {
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.order - b.order;
  });

  return {
    globalCode: globalBlocks.join('\n'),
    snippets,
  };
}

export interface HsnipFlagInfo {
  code: string;
  label: string;
  description: string;
}

export function describeHsnipFlags(flags: HsnipFlags): HsnipFlagInfo[] {
  const result: HsnipFlagInfo[] = [];
  if (flags.auto) {
    result.push({
      code: 'A',
      label: '自动展开',
      description: '输入触发词后立即自动展开，无需按 Tab',
    });
  }
  if (flags.mathOnly) {
    result.push({
      code: 'm',
      label: '仅数学模式',
      description: '仅在 $...$ 数学模式内生效',
    });
  }
  if (flags.textOnly) {
    result.push({
      code: 'M',
      label: '仅文本模式',
      description: '仅在普通正文（非数学模式）内生效',
    });
  }
  if (flags.inWord) {
    result.push({
      code: 'i',
      label: '词内触发',
      description: '允许紧接在其他字母/字符之后触发',
    });
  }
  if (flags.wordBoundary) {
    result.push({
      code: 'w',
      label: '词边界',
      description: '仅在单词边界处触发',
    });
  }
  if (flags.beginningOfLine) {
    result.push({
      code: 'b',
      label: '行首触发',
      description: '仅当触发词前只有空白字符时触发',
    });
  }
  return result;
}

export function getHsnipSections(
  parsed: ParsedHsnips | null
): Array<{ name: string; count: number }> {
  if (!parsed || parsed.snippets.length === 0) return [];
  const map = new Map<string, { count: number; minOrder: number }>();
  for (const snip of parsed.snippets) {
    const key = snip.section || '未分组';
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      if (snip.order < existing.minOrder) existing.minOrder = snip.order;
    } else {
      map.set(key, { count: 1, minOrder: snip.order });
    }
  }
  return Array.from(map.entries())
    .sort((a, b) => a[1].minOrder - b[1].minOrder)
    .map(([name, info]) => ({ name, count: info.count }));
}

/**
 * Determines whether cursor offset `pos` in a Typst document is currently inside math ($...$)
 * or inside an ignored region (comments / raw code blocks / inline raw).
 */
export function isCursorInTypstMath(
  doc: string,
  pos: number
): { inMath: boolean; inIgnored: boolean } {
  const limit = Math.min(pos, doc.length);
  let i = 0;
  let inMath = false;

  while (i < limit) {
    const ch = doc[i];

    // Escaped character
    if (ch === '\\') {
      i += 2;
      continue;
    }

    // Line comment
    if (ch === '/' && i + 1 < doc.length && doc[i + 1] === '/') {
      // If inside math and cursor is right after `//` (e.g. typing `//` to trigger `frac`), stay in math
      if (inMath && limit <= i + 2) {
        return { inMath: true, inIgnored: false };
      }
      i += 2;
      while (i < doc.length && doc[i] !== '\n') {
        if (i === limit) return { inMath: false, inIgnored: true };
        i++;
      }
      if (i >= limit) return { inMath: false, inIgnored: true };
      i++;
      continue;
    }

    // Nested block comment
    if (ch === '/' && i + 1 < doc.length && doc[i + 1] === '*') {
      i += 2;
      let depth = 1;
      while (i < doc.length && depth > 0) {
        if (i >= limit) return { inMath: false, inIgnored: true };
        if (doc[i] === '/' && i + 1 < doc.length && doc[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (doc[i] === '*' && i + 1 < doc.length && doc[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      if (depth > 0 || i > limit) return { inMath: false, inIgnored: true };
      continue;
    }

    // Raw code span / fenced raw block
    if (!inMath && ch === '`') {
      let tickCount = 0;
      while (i < doc.length && doc[i] === '`') {
        tickCount++;
        i++;
      }
      if (tickCount === 2) {
        if (i > limit) return { inMath: false, inIgnored: true };
        continue;
      }
      if (i >= limit) return { inMath: false, inIgnored: true };
      let closed = false;
      while (i < doc.length) {
        if (i >= limit) return { inMath: false, inIgnored: true };
        if (doc[i] === '`') {
          let closeCount = 0;
          while (i < doc.length && doc[i] === '`') {
            closeCount++;
            i++;
          }
          if (closeCount >= tickCount) {
            closed = true;
            break;
          }
        } else {
          i++;
        }
      }
      if (!closed || i > limit) return { inMath: false, inIgnored: true };
      continue;
    }

    // String literal inside math
    if (inMath && ch === '"') {
      i++;
      while (i < doc.length && doc[i] !== '"') {
        if (doc[i] === '\\') i += 2;
        else i++;
      }
      if (i < doc.length) i++;
      if (i > limit) return { inMath: true, inIgnored: false };
      continue;
    }

    if (ch === '$') {
      inMath = !inMath;
      i++;
      continue;
    }

    i++;
  }

  return { inMath, inIgnored: false };
}

const LITERAL_DOLLAR_TOKEN = '\u0000SNOTE_DOLLAR\u0000';

/**
 * Unescapes HyperSnips body text outside ``...`` JS blocks:
 * `\\` -> `\`, `\$` -> literal dollar marker
 */
function unescapeBodyTextSegment(segment: string): string {
  let out = '';
  for (let i = 0; i < segment.length; i++) {
    if (segment[i] === '\\' && i + 1 < segment.length) {
      const next = segment[i + 1];
      if (next === '\\') {
        out += '\\';
        i++;
        continue;
      }
      if (next === '$') {
        out += LITERAL_DOLLAR_TOKEN;
        i++;
        continue;
      }
    }
    out += segment[i];
  }
  return out;
}

function findMatchingBrace(str: string, openIdx: number): number {
  let depth = 1;
  let i = openIdx + 1;
  while (i < str.length && depth > 0) {
    if (str[i] === '\\' && i + 1 < str.length) {
      i += 2;
      continue;
    }
    if (str[i] === '{') depth++;
    else if (str[i] === '}') depth--;
    i++;
  }
  return depth === 0 ? i - 1 : -1;
}

function flattenNestedDefault(
  def: string,
  defaultsMap: Map<number, string>
): string {
  let out = '';
  let i = 0;
  while (i < def.length) {
    if (def[i] === '\\' && i + 1 < def.length) {
      if (def[i + 1] === '}' || def[i + 1] === '{') {
        out += def[i + 1];
        i += 2;
        continue;
      }
    }
    if (def[i] === '$' && i + 1 < def.length && def[i + 1] === '{') {
      const closeIdx = findMatchingBrace(def, i + 1);
      if (closeIdx >= 0) {
        const inner = def.slice(i + 2, closeIdx);
        const colonIdx = inner.indexOf(':');
        if (colonIdx >= 0) {
          const numStr = inner.slice(0, colonIdx);
          const subDef = inner.slice(colonIdx + 1);
          const num = Number.parseInt(numStr, 10);
          const flatSub = flattenNestedDefault(subDef, defaultsMap);
          if (Number.isFinite(num) && !defaultsMap.has(num) && flatSub) {
            defaultsMap.set(num, flatSub);
          }
          out += flatSub;
        } else {
          const num = Number.parseInt(inner, 10);
          out += Number.isFinite(num) ? (defaultsMap.get(num) ?? '') : '';
        }
        i = closeIdx + 1;
        continue;
      }
    }
    if (def[i] === '$' && i + 1 < def.length && /\d/.test(def[i + 1])) {
      let j = i + 1;
      while (j < def.length && /\d/.test(def[j])) j++;
      const num = Number.parseInt(def.slice(i + 1, j), 10);
      out += defaultsMap.get(num) ?? '';
      i = j;
      continue;
    }
    out += def[i];
    i++;
  }
  return out;
}

/**
 * Converts a VS Code / HyperSnips template string (with `$0`, `$1`, `${1:default}`, `${VISUAL}`,
 * nested defaults, and literal `{}` / `$`) into a valid CodeMirror 6 `snippet()` template.
 */
export function vscodeTemplateToCmSnippet(
  rawTemplate: string,
  visualText = ''
): string {
  const cleanVisual = visualText.replace(/\$/g, LITERAL_DOLLAR_TOKEN);
  let src = rawTemplate.replace(/\$\{VISUAL\}/g, cleanVisual);

  const defaultsMap = new Map<number, string>();

  // First pass: collect first default per tabstop so mirrored bare `$1` / `${1}` can share defaults
  let scanIdx = 0;
  while (scanIdx < src.length) {
    if (src[scanIdx] === '$' && src[scanIdx + 1] === '{') {
      const closeIdx = findMatchingBrace(src, scanIdx + 1);
      if (closeIdx >= 0) {
        const inner = src.slice(scanIdx + 2, closeIdx);
        const colonIdx = inner.indexOf(':');
        if (colonIdx >= 0) {
          const num = Number.parseInt(inner.slice(0, colonIdx), 10);
          if (Number.isFinite(num) && !defaultsMap.has(num)) {
            const flat = flattenNestedDefault(
              inner.slice(colonIdx + 1),
              defaultsMap
            );
            defaultsMap.set(num, flat);
          }
        }
        scanIdx = closeIdx + 1;
        continue;
      }
    }
    scanIdx++;
  }

  // Second pass: emit CodeMirror 6 snippet string
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    // Placeholder `${...}`
    if (ch === '$' && i + 1 < src.length && src[i + 1] === '{') {
      const closeIdx = findMatchingBrace(src, i + 1);
      if (closeIdx >= 0) {
        const inner = src.slice(i + 2, closeIdx);
        const colonIdx = inner.indexOf(':');
        if (colonIdx >= 0) {
          const num = Number.parseInt(inner.slice(0, colonIdx), 10);
          const flat = flattenNestedDefault(
            inner.slice(colonIdx + 1),
            defaultsMap
          )
            .replace(/\{/g, '\\{')
            .replace(/\}/g, '\\}')
            .replaceAll(LITERAL_DOLLAR_TOKEN, '$');
          if (Number.isFinite(num)) {
            out += flat ? `\${${num}:${flat}}` : `\${${num}}`;
          } else {
            out += flat;
          }
        } else {
          const num = Number.parseInt(inner, 10);
          if (Number.isFinite(num)) {
            const def = (defaultsMap.get(num) ?? '')
              .replace(/\{/g, '\\{')
              .replace(/\}/g, '\\}')
              .replaceAll(LITERAL_DOLLAR_TOKEN, '$');
            out += num !== 0 && def ? `\${${num}:${def}}` : `\${${num}}`;
          } else {
            out += `\${${inner}}`;
          }
        }
        i = closeIdx + 1;
        continue;
      }
    }

    // Bare `$0`, `$1`, ...
    if (ch === '$' && i + 1 < src.length && /\d/.test(src[i + 1])) {
      let j = i + 1;
      while (j < src.length && /\d/.test(src[j])) j++;
      const num = Number.parseInt(src.slice(i + 1, j), 10);
      const def = (defaultsMap.get(num) ?? '')
        .replace(/\{/g, '\\{')
        .replace(/\}/g, '\\}')
        .replaceAll(LITERAL_DOLLAR_TOKEN, '$');
      out += num !== 0 && def ? `\${${num}:${def}}` : `\${${num}}`;
      i = j;
      continue;
    }

    // Literal braces must be escaped for CodeMirror's Snippet.parse
    if (ch === '{' || ch === '}') {
      out += `\\${ch}`;
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  return out.replaceAll(LITERAL_DOLLAR_TOKEN, '$');
}

const fnCache = new WeakMap<ParsedHsnip, Map<string, (...args: unknown[]) => string>>();

function runSnippetJsBlock(
  snippet: ParsedHsnip,
  code: string,
  globalCode: string,
  match: RegExpExecArray | string[],
  triggerText: string
): string {
  let perSnippet = fnCache.get(snippet);
  if (!perSnippet) {
    perSnippet = new Map();
    fnCache.set(snippet, perSnippet);
  }
  let fn = perSnippet.get(code);
  if (!fn) {
    try {
      fn = new Function(
        'm',
        't',
        `${globalCode}\nlet rv = "";\n${code}\nreturn rv == null ? "" : String(rv);`
      ) as (...args: unknown[]) => string;
    } catch {
      fn = () => '';
    }
    perSnippet.set(code, fn);
  }

  try {
    return fn(match, triggerText);
  } catch {
    return '';
  }
}

export function evaluateHsnipMatch(
  snippet: ParsedHsnip,
  match: RegExpExecArray | string[],
  globalCode: string,
  visualText = ''
): string {
  const body = snippet.body;
  const triggerText = match[0] ?? snippet.trigger;

  // Split around ``...`` JS interpolation blocks
  let assembled = '';
  let cursor = 0;
  const jsRegex = /``([\s\S]*?)``/g;
  let jm: RegExpExecArray | null;

  while ((jm = jsRegex.exec(body)) !== null) {
    if (jm.index > cursor) {
      assembled += unescapeBodyTextSegment(body.slice(cursor, jm.index));
    }
    assembled += runSnippetJsBlock(snippet, jm[1], globalCode, match, triggerText);
    cursor = jm.index + jm[0].length;
  }

  if (cursor < body.length) {
    assembled += unescapeBodyTextSegment(body.slice(cursor));
  }

  return vscodeTemplateToCmSnippet(assembled, visualText);
}

export function findMatchingHsnip(
  parsed: ParsedHsnips,
  doc: string,
  pos: number,
  mode: 'auto' | 'manual'
): HsnipMatch | null {
  const { inMath, inIgnored } = isCursorInTypstMath(doc, pos);
  if (inIgnored) return null;

  const lineStart = doc.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
  const lineBefore = doc.slice(lineStart, pos);
  if (!lineBefore) return null;

  for (const snip of parsed.snippets) {
    if (mode === 'auto' && !snip.flags.auto) continue;
    if (snip.flags.mathOnly && !inMath) continue;
    if (snip.flags.textOnly && inMath) continue;

    // Avoid nesting `$...$` auto-math openers when already inside math mode
    if (
      mode === 'auto' &&
      !snip.flags.mathOnly &&
      inMath &&
      snip.body.trimStart().startsWith('$')
    ) {
      continue;
    }

    let matchStart = -1;
    let matchObj: RegExpExecArray | string[] | null = null;

    if (snip.isRegex && snip.regex) {
      const m = snip.regex.exec(lineBefore);
      if (!m || m[0].length === 0) continue;
      matchStart = m.index;
      matchObj = m;
    } else if (!snip.isRegex) {
      if (!lineBefore.endsWith(snip.trigger)) continue;
      matchStart = lineBefore.length - snip.trigger.length;
      matchObj = [snip.trigger];
    }

    if (matchStart < 0 || !matchObj) continue;

    if (snip.flags.beginningOfLine) {
      const prefix = lineBefore.slice(0, matchStart);
      if (!/^\s*$/.test(prefix)) continue;
    }

    if (snip.flags.wordBoundary && matchStart > 0) {
      const prevChar = lineBefore[matchStart - 1];
      if (/[A-Za-z0-9_]/.test(prevChar)) continue;
    }

    return {
      snippet: snip,
      from: lineStart + matchStart,
      to: pos,
      match: matchObj,
    };
  }

  return null;
}
