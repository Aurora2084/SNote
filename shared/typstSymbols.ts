import { TYPST_SYMBOLS_RAW } from './typstSymbolsData';

export type SymbolCategoryId =
  | 'control'
  | 'space'
  | 'delimiters'
  | 'greek'
  | 'arrows'
  | 'relations'
  | 'operators'
  | 'logic'
  | 'calculus'
  | 'letters'
  | 'accents'
  | 'punctuation'
  | 'shapes'
  | 'currency'
  | 'misc';

export interface SymbolCategoryMeta {
  id: SymbolCategoryId;
  title: string;
  zhTitle: string;
}

export const SYMBOL_CATEGORIES: readonly SymbolCategoryMeta[] = [
  { id: 'control', title: 'Control', zhTitle: '控制字符' },
  { id: 'space', title: 'Space', zhTitle: '空格' },
  { id: 'delimiters', title: 'Delimiters', zhTitle: '定界符' },
  { id: 'greek', title: 'Greek', zhTitle: '希腊字母' },
  { id: 'arrows', title: 'Arrows', zhTitle: '箭头' },
  { id: 'relations', title: 'Relations', zhTitle: '关系符' },
  { id: 'operators', title: 'Operators', zhTitle: '运算符' },
  { id: 'logic', title: 'Logic & Sets', zhTitle: '逻辑与集合' },
  { id: 'calculus', title: 'Calculus & Big', zhTitle: '微积分与大型算子' },
  { id: 'letters', title: 'Letters & Blackboard', zhTitle: '双线体与特殊字母' },
  { id: 'accents', title: 'Accents & Marks', zhTitle: '重音与标记' },
  { id: 'punctuation', title: 'Punctuation & Dashes', zhTitle: '标点与连字符' },
  { id: 'shapes', title: 'Shapes & Geometry', zhTitle: '几何与图形' },
  { id: 'currency', title: 'Currency', zhTitle: '货币' },
  { id: 'misc', title: 'Misc', zhTitle: '音乐、天文与其他' },
] as const;

const CATEGORY_MAP = new Map<SymbolCategoryId, SymbolCategoryMeta>(
  SYMBOL_CATEGORIES.map((c) => [c.id, c])
);

export interface TypstSymbolEntry {
  name: string;
  mathCode: string;
  markupCode: string;
  value: string;
  displayLabel: string;
  codepoint: string;
  category: SymbolCategoryId;
  shorthand: string;
}

function formatCodepoints(value: string): string {
  const parts: string[] = [];
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined) {
      parts.push(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
    }
  }
  return parts.join(' ');
}

export const TYPST_SYMBOLS: readonly TypstSymbolEntry[] = TYPST_SYMBOLS_RAW.map(
  (row) => {
    const name = row[0];
    const value = row[1];
    const category = row[2] as SymbolCategoryId;
    const displayLabel = row[3] ?? '';
    const shorthand = row[4] ?? '';
    return {
      name,
      mathCode: name,
      markupCode: `#sym.${name}`,
      value,
      displayLabel,
      codepoint: formatCodepoints(value),
      category,
      shorthand,
    };
  }
);

export function getSymbolCategoryMeta(
  id: SymbolCategoryId
): SymbolCategoryMeta {
  return CATEGORY_MAP.get(id) ?? SYMBOL_CATEGORIES[SYMBOL_CATEGORIES.length - 1];
}

export function searchTypstSymbols(
  query: string,
  category: SymbolCategoryId | 'all' = 'all'
): TypstSymbolEntry[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return TYPST_SYMBOLS.filter((sym) => {
    if (category !== 'all' && sym.category !== category) {
      return false;
    }
    if (tokens.length === 0) {
      return true;
    }
    const catMeta = CATEGORY_MAP.get(sym.category);
    const haystack = [
      sym.name,
      sym.markupCode,
      sym.value,
      sym.displayLabel,
      sym.codepoint,
      sym.shorthand,
      catMeta?.title ?? '',
      catMeta?.zhTitle ?? '',
    ]
      .join(' ')
      .toLowerCase();

    return tokens.every((tok) => haystack.includes(tok));
  });
}
