import { describe, expect, it } from 'vitest';
import {
  SYMBOL_CATEGORIES,
  TYPST_SYMBOLS,
  searchTypstSymbols,
} from './typstSymbols';

describe('Typst built-in symbol catalog', () => {
  it('contains >800 unique symbols with cleanly unescaped values', () => {
    expect(TYPST_SYMBOLS.length).toBeGreaterThan(800);

    const seen = new Set<string>();
    for (const sym of TYPST_SYMBOLS) {
      expect(seen.has(sym.name)).toBe(false);
      seen.add(sym.name);
      expect(sym.value).not.toContain('\\u{');
      expect(sym.markupCode).toBe(`#sym.${sym.name}`);
      expect(sym.codepoint.startsWith('U+')).toBe(true);
    }
  });

  it('includes Control and Space categories with display labels matching Tinymist', () => {
    const control = TYPST_SYMBOLS.filter((s) => s.category === 'control');
    expect(control.map((s) => s.name)).toEqual([
      'lrm',
      'rlm',
      'wj',
      'zwj',
      'zwnj',
      'zws',
    ]);
    expect(control.find((s) => s.name === 'zws')?.displayLabel).toBe('zwsp');

    const space = TYPST_SYMBOLS.filter((s) => s.category === 'space');
    expect(space.length).toBe(13);
    expect(space[0].name).toBe('space');
    expect(space[0].displayLabel).toBe('␣');
    expect(space.find((s) => s.name === 'space.nobreak')?.displayLabel).toBe('nbsp');
    expect(space.find((s) => s.name === 'space.third')?.displayLabel).toBe('⅓emsp');
    expect(space.find((s) => s.name === 'space.hair')?.displayLabel).toBe('hairsp');
  });

  it('covers valid category ids and supports multi-field search', () => {
    const validIds = new Set(SYMBOL_CATEGORIES.map((c) => c.id));
    for (const sym of TYPST_SYMBOLS) {
      expect(validIds.has(sym.category)).toBe(true);
    }

    const arrowHits = searchTypstSymbols('->');
    expect(arrowHits.some((s) => s.name === 'arrow.r')).toBe(true);

    const greekHits = searchTypstSymbols('希腊');
    expect(greekHits.some((s) => s.name === 'alpha')).toBe(true);

    const thinHits = searchTypstSymbols('U+2009');
    expect(thinHits.some((s) => s.name === 'space.thin')).toBe(true);
  });
});
