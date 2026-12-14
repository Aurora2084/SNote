import fs from 'node:fs';
import path from 'node:path';
import { snippet } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  describeHsnipFlags,
  evaluateHsnipMatch,
  findMatchingHsnip,
  getHsnipSections,
  isCursorInTypstMath,
  parseHsnipsFile,
  vscodeTemplateToCmSnippet,
} from './hsnips';

const typstHsnipsSource = fs.readFileSync(
  path.resolve(__dirname, '../snippets/typst.hsnips'),
  'utf-8'
);

describe('HyperSnips engine with typst.hsnips', () => {
  const parsed = parseHsnipsFile(typstHsnipsSource);

  it('parses typst.hsnips global helpers and >150 snippets', () => {
    expect(parsed.globalCode).toContain('function gen_matrix');
    expect(parsed.snippets.length).toBeGreaterThan(150);
  });

  it('extracts section, subsection, flagStr, line, and flag descriptions', () => {
    const slash = parsed.snippets.find((s) => s.trigger === '//');
    expect(slash).toBeDefined();
    expect(slash?.section).toBe('Fraction');
    expect(slash?.subsection).toBe('');
    expect(slash?.flagStr).toBe('iAm');
    expect(slash?.line).toBeGreaterThan(100);

    const xhat = parsed.snippets.find(
      (s) => s.isRegex && s.trigger.includes('(hat|HAT)')
    );
    expect(xhat).toBeDefined();
    expect(xhat?.section).toBe('Hat / Accent Operation');
    expect(xhat?.subsection).toBe('Auto Capture (后缀式)');

    const psiket = parsed.snippets.find(
      (s) => s.isRegex && s.trigger.includes('ket')
    );
    expect(psiket?.section).toBe('Quantum Mechanics');

    const flagInfos = describeHsnipFlags(slash!.flags);
    expect(flagInfos.map((f) => f.code)).toEqual(['A', 'm', 'i']);

    const sections = getHsnipSections(parsed);
    expect(sections.length).toBeGreaterThan(10);
    expect(sections[0].name).toBe('Fraction');
  });

  it('detects Typst math mode accurately while ignoring comments, escaped dollars, and raw blocks', () => {
    const doc = [
      '普通文本 \\$100 和 `inline $code`',
      '// 注释 $not_math',
      '行内公式 $a + b$ 结束。',
      '正在公式中 $x + ',
    ].join('\n');

    expect(isCursorInTypstMath(doc, doc.indexOf('普通文本'))).toEqual({
      inMath: false,
      inIgnored: false,
    });
    expect(isCursorInTypstMath(doc, doc.indexOf('code'))).toEqual({
      inMath: false,
      inIgnored: true,
    });
    expect(isCursorInTypstMath(doc, doc.indexOf('not_math'))).toEqual({
      inMath: false,
      inIgnored: true,
    });
    expect(isCursorInTypstMath(doc, doc.indexOf('a + b') + 1)).toEqual({
      inMath: true,
      inIgnored: false,
    });
    expect(isCursorInTypstMath(doc, doc.indexOf('结束'))).toEqual({
      inMath: false,
      inIgnored: false,
    });
    expect(isCursorInTypstMath(doc, doc.length)).toEqual({
      inMath: true,
      inIgnored: false,
    });
  });

  it('auto-expands text-mode and math-mode triggers with JS helpers and priorities', () => {
    // Text-mode `lm` -> `$${1}$${0}`
    const docLm = '公式 lm';
    const mLm = findMatchingHsnip(parsed, docLm, docLm.length, 'auto');
    expect(mLm?.snippet.trigger).toBe('lm');
    expect(
      evaluateHsnipMatch(mLm!.snippet, mLm!.match, parsed.globalCode)
    ).toBe('$${1}$${0}');

    // Math-only `xhat` does NOT expand outside math
    expect(findMatchingHsnip(parsed, 'xhat', 4, 'auto')).toBeNull();

    // Inside math: `xhat` -> `hat(x)`
    const mHat = findMatchingHsnip(parsed, '$xhat$', 5, 'auto');
    expect(mHat).not.toBeNull();
    expect(
      evaluateHsnipMatch(mHat!.snippet, mHat!.match, parsed.globalCode)
    ).toBe('hat(x)');

    // Priority check: `x_12` -> `x_(12)$0` instead of `([A-Za-z])(\d)`
    const mSub = findMatchingHsnip(parsed, '$x_12$', 5, 'auto');
    expect(
      evaluateHsnipMatch(mSub!.snippet, mSub!.match, parsed.globalCode)
    ).toBe('x_(12)${0}');

    // Global JS matrix generator: `bmat2` -> `mat(delim: bracket.l, ${1}, ${2};\n  ${3}, ${4})${0}`
    const mBmat = findMatchingHsnip(parsed, '$bmat2$', 6, 'auto');
    expect(mBmat).not.toBeNull();
    expect(
      evaluateHsnipMatch(mBmat!.snippet, mBmat!.match, parsed.globalCode)
    ).toBe('mat(delim: bracket.l, ${1}, ${2};\n  ${3}, ${4})${0}');

    // Quantum mechanics: `psiket` -> `lr(|psi chevron.r)`
    const mKet = findMatchingHsnip(parsed, '$psiket$', 7, 'auto');
    expect(mKet).not.toBeNull();
    expect(
      evaluateHsnipMatch(mKet!.snippet, mKet!.match, parsed.globalCode)
    ).toBe('lr(|psi chevron.r)');

    // LaTeX rescue: `\alpha` -> `alpha` and `\mathbb{R}` -> `RR`
    const mAlpha = findMatchingHsnip(parsed, '$\\alpha$', 7, 'auto');
    expect(
      evaluateHsnipMatch(mAlpha!.snippet, mAlpha!.match, parsed.globalCode)
    ).toBe('alpha');

    const mBb = findMatchingHsnip(parsed, '$\\mathbb{R}$', 11, 'auto');
    expect(
      evaluateHsnipMatch(mBb!.snippet, mBb!.match, parsed.globalCode)
    ).toBe('RR');

    // `TR` -> `^"T"${0}`
    const mTr = findMatchingHsnip(parsed, '$A TR$', 5, 'auto');
    expect(
      evaluateHsnipMatch(mTr!.snippet, mTr!.match, parsed.globalCode)
    ).toBe('^"T"${0}');
  });

  it('supports ${VISUAL} in fraction `//` and manual Tab triggers like `pmat` and `table22`', () => {
    const mSlash = findMatchingHsnip(parsed, '$//$', 3, 'auto');
    expect(mSlash?.snippet.trigger).toBe('//');
    expect(
      evaluateHsnipMatch(mSlash!.snippet, mSlash!.match, parsed.globalCode, 'a + b')
    ).toBe('frac(a + b, ${1})${0}');

    const mPmat = findMatchingHsnip(parsed, '$pmat$', 5, 'manual');
    expect(mPmat?.snippet.trigger).toBe('pmat');
    expect(
      evaluateHsnipMatch(mPmat!.snippet, mPmat!.match, parsed.globalCode)
    ).toBe('mat(${1})${0}');

    const mTable = findMatchingHsnip(parsed, 'table22', 7, 'auto');
    expect(mTable).not.toBeNull();
    expect(
      evaluateHsnipMatch(mTable!.snippet, mTable!.match, parsed.globalCode)
    ).toContain('#table(\n  columns: 2,');
  });

  it('converts every snippet in typst.hsnips into a valid CodeMirror 6 snippet template without throwing', () => {
    expect(vscodeTemplateToCmSnippet('_{${1:-oo}}^{${2:oo}}$0')).toBe(
      '_\\{${1:-oo}\\}^\\{${2:oo}\\}${0}'
    );

    for (const snip of parsed.snippets) {
      const dummyMatch = snip.isRegex
        ? (['x2', 'x', '2', 'b', '2'] as unknown as RegExpExecArray)
        : [snip.trigger];
      const cmTemplate = evaluateHsnipMatch(
        snip,
        dummyMatch,
        parsed.globalCode,
        'vis'
      );

      let state = EditorState.create({ doc: 'x' });
      expect(() => {
        snippet(cmTemplate)(
          {
            state,
            dispatch: (tr) => {
              state = state.update(tr).state;
            },
          },
          null,
          0,
          1
        );
      }).not.toThrow();
    }
  });
});
