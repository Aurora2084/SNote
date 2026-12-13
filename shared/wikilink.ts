import type { HeadingItem, UnlinkedMention, WikilinkMatch } from './types';

export function normalizeRelPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
}

export function stripTypExt(p: string): string {
  return p.replace(/\.typ$/i, '');
}

export function getBaseNameNoExt(relPath: string): string {
  const norm = normalizeRelPath(relPath);
  const slashIdx = norm.lastIndexOf('/');
  const base = slashIdx >= 0 ? norm.slice(slashIdx + 1) : norm;
  return stripTypExt(base);
}

export function getDirName(relPath: string): string {
  const norm = normalizeRelPath(relPath);
  const slashIdx = norm.lastIndexOf('/');
  return slashIdx >= 0 ? norm.slice(0, slashIdx) : '';
}

export function computeLineStarts(content: string): number[] {
  const starts = [0];
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

export function offsetToLineCol(
  lineStarts: number[],
  offset: number
): { line: number; col: number; lineIndex: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIndex = Math.max(0, hi);
  return {
    line: lineIndex + 1,
    col: offset - lineStarts[lineIndex] + 1,
    lineIndex,
  };
}

function getLineText(content: string, lineStarts: number[], lineIndex: number): string {
  const start = lineStarts[lineIndex];
  const end =
    lineIndex + 1 < lineStarts.length ? lineStarts[lineIndex + 1] - 1 : content.length;
  return content.slice(start, end).replace(/\r$/, '');
}

/**
 * Finds character ranges [start, end) in Typst source that should be ignored
 * when scanning for wikilinks, headings, or unlinked mentions:
 * - Fenced raw blocks (```...```)
 * - Inline raw spans (`...`)
 * - Line comments (//...)
 * - Nested block comments (/* ... *\/)
 * - Math spans ($...$)
 */
export function findIgnoredRanges(content: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const len = content.length;
  let i = 0;

  while (i < len) {
    const ch = content[i];

    // Escaped character in markup mode
    if (ch === '\\') {
      i += 2;
      continue;
    }

    // Line comment: // ... \n
    if (ch === '/' && i + 1 < len && content[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && content[i] !== '\n') i++;
      ranges.push([start, i]);
      continue;
    }

    // Block comment (Typst supports nested /* /* */ */)
    if (ch === '/' && i + 1 < len && content[i + 1] === '*') {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < len && depth > 0) {
        if (content[i] === '/' && i + 1 < len && content[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (content[i] === '*' && i + 1 < len && content[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      ranges.push([start, i]);
      continue;
    }

    // Raw code spans / fenced blocks
    if (ch === '`') {
      const start = i;
      let tickCount = 0;
      while (i < len && content[i] === '`') {
        tickCount++;
        i++;
      }
      if (tickCount === 2) {
        ranges.push([start, i]);
        continue;
      }
      let closed = false;
      while (i < len) {
        if (content[i] === '`') {
          let closeCount = 0;
          while (i < len && content[i] === '`') {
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
      ranges.push([start, closed ? i : len]);
      continue;
    }

    // Math span: $ ... $
    if (ch === '$') {
      const start = i;
      i++;
      while (i < len) {
        if (content[i] === '\\') {
          i += 2;
          continue;
        }
        if (content[i] === '"') {
          i++;
          while (i < len && content[i] !== '"') {
            if (content[i] === '\\') i += 2;
            else i++;
          }
          if (i < len) i++;
          continue;
        }
        if (content[i] === '$') {
          i++;
          break;
        }
        i++;
      }
      ranges.push([start, i]);
      continue;
    }

    i++;
  }

  return ranges;
}

function isInsideRanges(offset: number, ranges: Array<[number, number]>): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [s, e] = ranges[mid];
    if (offset < s) {
      hi = mid - 1;
    } else if (offset >= e) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

function overlapsAnyRange(
  start: number,
  end: number,
  ranges: Array<[number, number]>
): boolean {
  for (const [rs, re] of ranges) {
    if (re <= start) continue;
    if (rs >= end) break;
    return true;
  }
  return false;
}

/**
 * Extracts all Obsidian-style [[wikilinks]] outside ignored code/math/comment regions.
 * Supports: [[Target]], [[Target|Alias]], [[Target#Heading]], [[Target#Heading|Alias]]
 */
export function extractWikilinks(content: string): WikilinkMatch[] {
  const ignored = findIgnoredRanges(content);
  const lineStarts = computeLineStarts(content);
  const matches: WikilinkMatch[] = [];
  const regex = /\[\[([^\[\]\r\n]+?)\]\]/g;
  let m: RegExpExecArray | null;

  while ((m = regex.exec(content)) !== null) {
    const start = m.index;
    const end = start + m[0].length;

    if (start > 0 && content[start - 1] === '\\') {
      continue;
    }
    if (overlapsAnyRange(start, end, ignored)) {
      continue;
    }

    const inner = m[1];
    const pipeIdx = inner.indexOf('|');
    const targetPart = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const aliasRaw = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : '';
    const alias = aliasRaw.length > 0 ? aliasRaw : null;

    const hashIdx = targetPart.indexOf('#');
    const target = (hashIdx >= 0 ? targetPart.slice(0, hashIdx) : targetPart).trim();
    const headingRaw = hashIdx >= 0 ? targetPart.slice(hashIdx + 1).trim() : '';
    const heading = headingRaw.length > 0 ? headingRaw : null;

    if (!target) {
      continue;
    }

    const displayText = alias ?? (heading ? `${target}#${heading}` : target);
    const pos = offsetToLineCol(lineStarts, start);
    const context = getLineText(content, lineStarts, pos.lineIndex).trim();

    matches.push({
      raw: m[0],
      target,
      heading,
      alias,
      displayText,
      start,
      end,
      line: pos.line,
      col: pos.col,
      context,
    });
  }

  return matches;
}

/**
 * Resolves a wikilink target against all `.typ` relative paths in the vault.
 */
export function resolveWikilinkTarget(
  target: string,
  fromRelPath: string,
  allRelPaths: string[]
): string | null {
  const cleanTarget = stripTypExt(normalizeRelPath(target));
  if (!cleanTarget) return null;
  const targetLower = cleanTarget.toLowerCase();

  const normalizedPaths = allRelPaths.map((p) => ({
    original: normalizeRelPath(p),
    idLower: stripTypExt(normalizeRelPath(p)).toLowerCase(),
    baseLower: getBaseNameNoExt(p).toLowerCase(),
  }));

  // 1. Exact path match
  const exact = normalizedPaths.find((item) => item.idLower === targetLower);
  if (exact) return exact.original;

  // 2. Relative to current directory
  const currentDir = getDirName(fromRelPath);
  if (currentDir) {
    const relCandidate = normalizeRelPath(`${currentDir}/${cleanTarget}`).toLowerCase();
    const relMatch = normalizedPaths.find((item) => item.idLower === relCandidate);
    if (relMatch) return relMatch.original;
  }

  // 3. Unique or shortest-path basename match
  const targetBase = targetLower.includes('/')
    ? targetLower.slice(targetLower.lastIndexOf('/') + 1)
    : targetLower;

  if (!targetLower.includes('/')) {
    const baseMatches = normalizedPaths.filter((item) => item.baseLower === targetBase);
    if (baseMatches.length === 1) {
      return baseMatches[0].original;
    }
    if (baseMatches.length > 1) {
      baseMatches.sort((a, b) => {
        if (a.original.length !== b.original.length) {
          return a.original.length - b.original.length;
        }
        return a.original.localeCompare(b.original);
      });
      return baseMatches[0].original;
    }
  }

  return null;
}

/**
 * Extracts Typst headings (`= Title`, `== Sub`, etc.) outside ignored ranges.
 */
export function extractHeadings(content: string): HeadingItem[] {
  const ignored = findIgnoredRanges(content);
  const lineStarts = computeLineStarts(content);
  const headings: HeadingItem[] = [];

  for (let i = 0; i < lineStarts.length; i++) {
    const lineStart = lineStarts[i];
    if (isInsideRanges(lineStart, ignored)) continue;
    const lineText = getLineText(content, lineStarts, i);
    const m = /^\s*(=+)\s+(.+?)\s*$/.exec(lineText);
    if (m) {
      const level = Math.min(6, m[1].length);
      const text = m[2].replace(/\s*<[^>\s]+>\s*$/, '').trim();
      if (text) {
        headings.push({ level, text, line: i + 1 });
      }
    }
  }

  return headings;
}

export function extractTitle(content: string, fallbackName: string): string {
  const headings = extractHeadings(content);
  const h1 = headings.find((h) => h.level === 1);
  return h1 ? h1.text : fallbackName;
}

export function escapeTypstString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
}

/**
 * Replaces `[[wikilinks]]` with Typst `#link(...)` expressions for live SVG preview
 * or clean styled text for PDF export, without mutating the source file on disk.
 */
export function preprocessTypstForPreview(
  content: string,
  fromRelPath: string,
  allRelPaths: string[],
  options: { theme: 'dark' | 'light'; forPdf?: boolean }
): string {
  const links = extractWikilinks(content);
  if (links.length === 0) return content;

  let result = content;
  for (let i = links.length - 1; i >= 0; i--) {
    const link = links[i];
    const resolved = resolveWikilinkTarget(link.target, fromRelPath, allRelPaths);
    const escapedDisplay = escapeTypstString(link.displayText);

    let replacement: string;
    if (options.forPdf) {
      const pdfColor = resolved ? '#2563eb' : '#64748b';
      replacement = `#text(fill: rgb("${pdfColor}"), "${escapedDisplay}")`;
    } else {
      const encTarget = encodeURIComponent(link.target);
      const encHeading = link.heading ? encodeURIComponent(link.heading) : '';
      const resolvedFlag = resolved ? '1' : '0';
      const href = `snote://open?target=${encTarget}&heading=${encHeading}&resolved=${resolvedFlag}`;
      const color = resolved
        ? options.theme === 'dark'
          ? '#60a5fa'
          : '#2563eb'
        : options.theme === 'dark'
          ? '#94a3b8'
          : '#64748b';
      const stroke = resolved
        ? `0.6pt + rgb("${color}")`
        : `(paint: rgb("${color}"), thickness: 0.6pt, dash: "dashed")`;
      replacement = `#link("${href}")[#underline(stroke: ${stroke})[#text(fill: rgb("${color}"), "${escapedDisplay}")]]`;
    }

    result = result.slice(0, link.start) + replacement + result.slice(link.end);
  }

  return result;
}

/**
 * Rewrites wikilinks inside `content` that previously resolved to `oldRelPath`
 * so they point to `newRelPath`, preserving `#heading` and `|alias`.
 */
export function rewriteWikilinksOnRename(
  content: string,
  oldRelPath: string,
  newRelPath: string,
  fromRelPath: string,
  allRelPathsAfterRename: string[]
): { content: string; changed: boolean } {
  const normOld = normalizeRelPath(oldRelPath);
  const normNew = normalizeRelPath(newRelPath);
  const normOldLower = normOld.toLowerCase();
  const normNewLower = normNew.toLowerCase();

  const allRelPathsBefore = allRelPathsAfterRename.map((p) =>
    normalizeRelPath(p).toLowerCase() === normNewLower ? normOld : normalizeRelPath(p)
  );
  if (!allRelPathsBefore.some((p) => p.toLowerCase() === normOldLower)) {
    allRelPathsBefore.push(normOld);
  }

  const links = extractWikilinks(content);
  if (links.length === 0) return { content, changed: false };

  const newBase = getBaseNameNoExt(normNew);
  const newBaseLower = newBase.toLowerCase();
  const sameBaseCount = allRelPathsAfterRename.filter(
    (p) => getBaseNameNoExt(p).toLowerCase() === newBaseLower
  ).length;
  const preferredNewTarget =
    sameBaseCount <= 1 ? newBase : stripTypExt(normNew);

  let result = content;
  let changed = false;

  for (let i = links.length - 1; i >= 0; i--) {
    const link = links[i];
    const resolvedBefore = resolveWikilinkTarget(
      link.target,
      fromRelPath,
      allRelPathsBefore
    );
    if (!resolvedBefore || resolvedBefore.toLowerCase() !== normOldLower) {
      continue;
    }

    const headingPart = link.heading ? `#${link.heading}` : '';
    const aliasPart = link.alias ? `|${link.alias}` : '';
    const nextRaw = `[[${preferredNewTarget}${headingPart}${aliasPart}]]`;

    if (nextRaw !== link.raw) {
      result = result.slice(0, link.start) + nextRaw + result.slice(link.end);
      changed = true;
    }
  }

  return { content: result, changed };
}

function isAsciiWord(str: string): boolean {
  return /^[A-Za-z0-9_ -]+$/.test(str);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds plain-text occurrences of a note's name (or title) in other notes
 * outside code/math/comments and outside existing [[wikilinks]].
 */
export function findUnlinkedMentions(
  targetRelPath: string,
  targetName: string,
  targetTitle: string,
  notesContent: Record<
    string,
    { relPath: string; name: string; title: string; content: string }
  >
): UnlinkedMention[] {
  const normTarget = normalizeRelPath(targetRelPath).toLowerCase();

  const rawTerms = [targetName.trim(), targetTitle.trim()].filter(
    (t) => t.length >= 2
  );
  const terms: string[] = [];
  for (const t of rawTerms) {
    if (!terms.some((existing) => existing.toLowerCase() === t.toLowerCase())) {
      terms.push(t);
    }
  }
  if (terms.length === 0) return [];
  terms.sort((a, b) => b.length - a.length);

  const results: UnlinkedMention[] = [];

  for (const note of Object.values(notesContent)) {
    if (normalizeRelPath(note.relPath).toLowerCase() === normTarget) continue;
    const { content } = note;
    if (!content) continue;

    const ignored = findIgnoredRanges(content);
    const links = extractWikilinks(content);
    const excluded: Array<[number, number]> = [
      ...ignored,
      ...links.map((l): [number, number] => [l.start, l.end]),
    ].sort((a, b) => a[0] - b[0]);

    const lineStarts = computeLineStarts(content);
    const matchedSpans: Array<[number, number]> = [];

    for (const term of terms) {
      const escaped = escapeRegExp(term);
      const pattern = isAsciiWord(term)
        ? new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'gi')
        : new RegExp(escaped, 'gi');

      let m: RegExpExecArray | null;
      while ((m = pattern.exec(content)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (overlapsAnyRange(start, end, excluded)) continue;
        if (overlapsAnyRange(start, end, matchedSpans)) continue;

        matchedSpans.push([start, end]);
        matchedSpans.sort((a, b) => a[0] - b[0]);

        const pos = offsetToLineCol(lineStarts, start);
        results.push({
          sourceRelPath: note.relPath,
          sourceName: note.name,
          sourceTitle: note.title,
          line: pos.line,
          col: pos.col,
          start,
          end,
          matchedText: m[0],
          context: getLineText(content, lineStarts, pos.lineIndex).trim(),
        });
      }
    }
  }

  return results;
}
