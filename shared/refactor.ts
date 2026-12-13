import type { NoteRecord, RefactorLinkSuggestion } from './types';
import {
  computeLineStarts,
  extractWikilinks,
  findIgnoredRanges,
  normalizeRelPath,
  offsetToLineCol,
  resolveWikilinkTarget,
} from './wikilink';

export interface RawLlmSuggestionInput {
  phrase: string;
  target: string;
  lineHint?: number;
  reason?: string;
}

export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Try fenced JSON block or outermost braces
  }

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced) {
    try {
      const parsed = JSON.parse(fenced[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }

  return null;
}

function overlapsRange(
  start: number,
  end: number,
  ranges: Array<[number, number]>
): boolean {
  for (const [rs, re] of ranges) {
    if (re <= start) continue;
    if (rs >= end) continue;
    return true;
  }
  return false;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiTerm(str: string): boolean {
  return /^[A-Za-z0-9_ -]+$/.test(str);
}

/**
 * Validates LLM-suggested wikilinks against existing vault notes and Typst safe regions
 * (never touching $...$ math, raw code blocks, comments, or existing [[wikilinks]]).
 */
export function validateAndApplyLinkSuggestions(
  content: string,
  rawSuggestions: RawLlmSuggestionInput[],
  currentRelPath: string,
  notesMap: Record<string, NoteRecord>
): {
  refactoredContent: string;
  suggestions: RefactorLinkSuggestion[];
} {
  const normCurrent = normalizeRelPath(currentRelPath).toLowerCase();
  const allRelPaths = Object.keys(notesMap);
  if (allRelPaths.length === 0 || rawSuggestions.length === 0) {
    return { refactoredContent: content, suggestions: [] };
  }

  // Count basenames to emit disambiguated id when duplicate basenames exist
  const nameCounts = new Map<string, number>();
  for (const n of Object.values(notesMap)) {
    const key = n.name.toLowerCase();
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }

  const ignored = findIgnoredRanges(content);
  const existingLinks = extractWikilinks(content);
  const excluded: Array<[number, number]> = [
    ...ignored,
    ...existingLinks.map((l): [number, number] => [l.start, l.end]),
  ];

  const lineStarts = computeLineStarts(content);
  const scheduledEdits: Array<{
    start: number;
    end: number;
    replacement: string;
    suggestion: RefactorLinkSuggestion;
  }> = [];

  const usedTargets = new Set<string>();

  for (let idx = 0; idx < rawSuggestions.length; idx++) {
    const item = rawSuggestions[idx];
    const phrase = (item.phrase ?? '').trim();
    const targetRaw = (item.target ?? '').trim();
    if (!phrase || phrase.length < 2 || !targetRaw) continue;
    if (phrase.includes('[[') || phrase.includes(']]') || phrase.includes('\n')) {
      continue;
    }

    const resolvedRelPath = resolveWikilinkTarget(
      targetRaw,
      currentRelPath,
      allRelPaths
    );
    if (!resolvedRelPath) continue;
    if (normalizeRelPath(resolvedRelPath).toLowerCase() === normCurrent) {
      continue;
    }

    const targetNote = notesMap[resolvedRelPath];
    if (!targetNote) continue;

    // Avoid spamming duplicate links to the exact same note in one pass
    if (usedTargets.has(resolvedRelPath.toLowerCase())) continue;

    const escaped = escapeRegExp(phrase);
    const regex = isAsciiTerm(phrase)
      ? new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'g')
      : new RegExp(escaped, 'g');

    const candidates: Array<{ start: number; end: number; line: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = regex.exec(content)) !== null) {
      const s = m.index;
      const e = s + m[0].length;
      if (overlapsRange(s, e, excluded)) continue;
      // Avoid replacing Typst #function names or <labels>
      if (s > 0 && (content[s - 1] === '#' || content[s - 1] === '<' || content[s - 1] === '@')) {
        continue;
      }
      const pos = offsetToLineCol(lineStarts, s);
      candidates.push({ start: s, end: e, line: pos.line });
    }

    if (candidates.length === 0) continue;

    let chosen = candidates[0];
    if (typeof item.lineHint === 'number' && Number.isFinite(item.lineHint)) {
      chosen = candidates.reduce((best, cur) =>
        Math.abs(cur.line - item.lineHint!) < Math.abs(best.line - item.lineHint!)
          ? cur
          : best
      );
    }

    const isUnique = (nameCounts.get(targetNote.name.toLowerCase()) ?? 0) <= 1;
    const linkTarget = isUnique ? targetNote.name : targetNote.id;
    const replacement =
      phrase.toLowerCase() === targetNote.name.toLowerCase()
        ? `[[${phrase}]]`
        : `[[${linkTarget}|${phrase}]]`;

    excluded.push([chosen.start, chosen.end]);
    usedTargets.add(resolvedRelPath.toLowerCase());

    scheduledEdits.push({
      start: chosen.start,
      end: chosen.end,
      replacement,
      suggestion: {
        id: `sug_${idx}_${chosen.start}`,
        phrase,
        targetName: targetNote.name,
        targetRelPath: resolvedRelPath,
        replacement,
        line: chosen.line,
        reason: (item.reason ?? '').trim() || '匹配知识库相关概念',
        applied: true,
      },
    });
  }

  scheduledEdits.sort((a, b) => a.start - b.start);

  let refactored = content;
  for (let i = scheduledEdits.length - 1; i >= 0; i--) {
    const ed = scheduledEdits[i];
    refactored =
      refactored.slice(0, ed.start) +
      ed.replacement +
      refactored.slice(ed.end);
  }

  return {
    refactoredContent: refactored,
    suggestions: scheduledEdits.map((e) => e.suggestion),
  };
}

export function applySelectedSuggestions(
  originalContent: string,
  suggestions: RefactorLinkSuggestion[],
  currentRelPath: string,
  notesMap: Record<string, NoteRecord>
): string {
  const activeInputs: RawLlmSuggestionInput[] = suggestions
    .filter((s) => s.applied)
    .map((s) => ({
      phrase: s.phrase,
      target: s.targetRelPath,
      lineHint: s.line,
      reason: s.reason,
    }));

  return validateAndApplyLinkSuggestions(
    originalContent,
    activeInputs,
    currentRelPath,
    notesMap
  ).refactoredContent;
}

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  // LCS DP table for note-sized line counts
  if (n * m > 250000) {
    // Fallback linear summary for massive files
    const res: DiffLine[] = [];
    const maxLen = Math.max(n, m);
    for (let i = 0; i < maxLen; i++) {
      if (i < n && i < m && a[i] === b[i]) {
        res.push({ type: 'same', text: a[i], oldLine: i + 1, newLine: i + 1 });
      } else {
        if (i < n) res.push({ type: 'removed', text: a[i], oldLine: i + 1 });
        if (i < m) res.push({ type: 'added', text: b[i], newLine: i + 1 });
      }
    }
    return res;
  }

  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const diff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      diff.push({ type: 'same', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: 'removed', text: a[i], oldLine: i + 1 });
      i++;
    } else {
      diff.push({ type: 'added', text: b[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < n) {
    diff.push({ type: 'removed', text: a[i], oldLine: i + 1 });
    i++;
  }
  while (j < m) {
    diff.push({ type: 'added', text: b[j], newLine: j + 1 });
    j++;
  }
  return diff;
}
