import { describe, expect, it } from 'vitest';
import type { NoteRecord } from './types';
import {
  applySelectedSuggestions,
  computeLineDiff,
  extractJsonObject,
  validateAndApplyLinkSuggestions,
} from './refactor';

describe('LLM refactor & wikilink guardrail engine', () => {
  const notesMap: Record<string, NoteRecord> = {
    '当前笔记.typ': {
      relPath: '当前笔记.typ',
      id: '当前笔记',
      name: '当前笔记',
      title: '当前笔记',
      mtime: 1,
      headings: [],
      outgoingLinks: [],
    },
    '哈密顿量与算符.typ': {
      relPath: '哈密顿量与算符.typ',
      id: '哈密顿量与算符',
      name: '哈密顿量与算符',
      title: '哈密顿量与算符',
      mtime: 1,
      headings: [],
      outgoingLinks: [],
    },
    '数学/线性代数.typ': {
      relPath: '数学/线性代数.typ',
      id: '数学/线性代数',
      name: '线性代数',
      title: '线性代数',
      mtime: 1,
      headings: [],
      outgoingLinks: [],
    },
  };

  it('extracts JSON from plain or markdown fenced LLM responses', () => {
    expect(extractJsonObject('{"summary":"ok","suggestions":[]}')).toEqual({
      summary: 'ok',
      suggestions: [],
    });
    expect(
      extractJsonObject('结果如下：\n```json\n{"summary":"done"}\n```')
    ).toEqual({ summary: 'done' });
  });

  it('applies valid wikilink suggestions while protecting math, code, existing links, and rejecting hallucinated targets', () => {
    const content = [
      '= 笔记正文',
      '',
      '系统总能量算符称为哈密顿量，而正交对角化依赖线性代数。',
      '公式 $hat(H) = "哈密顿量"$ 和代码 `线性代数` 以及已有 [[哈密顿量与算符]] 不应被修改。',
    ].join('\n');

    const res = validateAndApplyLinkSuggestions(
      content,
      [
        {
          phrase: '哈密顿量',
          target: '哈密顿量与算符',
          lineHint: 3,
          reason: 'RAG 匹配',
        },
        {
          phrase: '线性代数',
          target: '线性代数',
          lineHint: 3,
          reason: '精确匹配',
        },
        {
          phrase: '系统总能量算符',
          target: '不存在的幻觉笔记',
          lineHint: 3,
          reason: '幻觉测试',
        },
        {
          phrase: '笔记正文',
          target: '当前笔记',
          lineHint: 1,
          reason: '禁止自链',
        },
      ],
      '当前笔记.typ',
      notesMap
    );

    expect(res.suggestions).toHaveLength(2);
    expect(res.refactoredContent).toContain('[[哈密顿量与算符|哈密顿量]]');
    expect(res.refactoredContent).toContain('[[线性代数]]');
    expect(res.refactoredContent).toContain('$hat(H) = "哈密顿量"$');
    expect(res.refactoredContent).toContain('`线性代数`');
    expect(res.refactoredContent).not.toContain('不存在的幻觉笔记');

    // Subset selection toggling
    const toggled = res.suggestions.map((s) =>
      s.phrase === '哈密顿量' ? { ...s, applied: false } : s
    );
    const partial = applySelectedSuggestions(
      content,
      toggled,
      '当前笔记.typ',
      notesMap
    );
    expect(partial).not.toContain('[[哈密顿量与算符|哈密顿量]]');
    expect(partial).toContain('[[线性代数]]');
  });

  it('computes clean line diff', () => {
    const diff = computeLineDiff('a\nb\nc', 'a\nb2\nc\nd');
    expect(diff.map((d) => `${d.type}:${d.text}`)).toEqual([
      'same:a',
      'removed:b',
      'added:b2',
      'same:c',
      'added:d',
    ]);
  });
});
