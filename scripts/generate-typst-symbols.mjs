import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const typstBin = path.join(rootDir, 'bin', 'typst.exe');
const outPath = path.join(rootDir, 'shared', 'typstSymbolsData.ts');

const querySource =
  '#let d = dictionary(sym); #metadata(d.pairs().map(((k, v)) => (k, repr(v)))) <syms>';

const rawJson = execFileSync(
  typstBin,
  ['query', '-', '<syms>', '--field', 'value', '--one'],
  {
    input: querySource,
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  }
);

const pairs = JSON.parse(rawJson);

function unescapeTypstString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'u' && raw[i + 2] === '{') {
        const end = raw.indexOf('}', i + 3);
        if (end !== -1) {
          const hex = raw.slice(i + 3, end);
          const cp = Number.parseInt(hex, 16);
          if (Number.isFinite(cp)) {
            out += String.fromCodePoint(cp);
          }
          i = end;
          continue;
        }
      } else if (next === '"') {
        out += '"';
        i++;
        continue;
      } else if (next === '\\') {
        out += '\\';
        i++;
        continue;
      } else if (next === 'n') {
        out += '\n';
        i++;
        continue;
      } else if (next === 'r') {
        out += '\r';
        i++;
        continue;
      } else if (next === 't') {
        out += '\t';
        i++;
        continue;
      }
    }
    out += raw[i];
  }
  return out;
}

function parseSymbolRepr(baseName, reprStr) {
  const results = [];
  const inner = reprStr.replace(/^symbol\(/, '').replace(/\)\s*$/, '').trim();

  // Match either ("mod", "val") or standalone "val" at top level of symbol(...)
  let i = 0;
  const readQuoted = () => {
    if (inner[i] !== '"') return null;
    i++;
    let buf = '';
    while (i < inner.length) {
      if (inner[i] === '\\' && i + 1 < inner.length) {
        buf += inner[i] + inner[i + 1];
        i += 2;
        continue;
      }
      if (inner[i] === '"') {
        i++;
        return unescapeTypstString(buf);
      }
      buf += inner[i];
      i++;
    }
    return unescapeTypstString(buf);
  };

  while (i < inner.length) {
    const ch = inner[i];
    if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === ',') {
      i++;
      continue;
    }
    if (ch === '"') {
      const val = readQuoted();
      if (val !== null) {
        results.push({ name: baseName, value: val });
      }
      continue;
    }
    if (ch === '(') {
      i++;
      while (i < inner.length && /\s/.test(inner[i])) i++;
      const mod = readQuoted();
      while (i < inner.length && (inner[i] === ',' || /\s/.test(inner[i]))) i++;
      const val = readQuoted();
      while (i < inner.length && inner[i] !== ')') i++;
      if (inner[i] === ')') i++;
      if (mod !== null && val !== null) {
        results.push({
          name: mod ? `${baseName}.${mod}` : baseName,
          value: val,
        });
      }
      continue;
    }
    i++;
  }

  return results;
}

const CONTROL_KEYS = new Set(['lrm', 'rlm', 'wj', 'zwj', 'zwnj', 'zws']);
const DELIMITER_KEYS = new Set([
  'wreath',
  'bar',
  'brace',
  'bracket',
  'paren',
  'chevron',
  'ceil',
  'floor',
  'fence',
  'mustache',
  'corner',
  'shell',
  'bag',
  'slash',
  'backslash',
]);
const GREEK_KEYS = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta',
  'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'omicron', 'pi', 'rho',
  'sigma', 'tau', 'upsilon', 'phi', 'chi', 'psi', 'omega',
  'Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta',
  'Iota', 'Kappa', 'Lambda', 'Mu', 'Nu', 'Xi', 'Omicron', 'Pi', 'Rho',
  'Sigma', 'Tau', 'Upsilon', 'Phi', 'Chi', 'Psi', 'Omega',
  'digamma', 'Digamma', 'dotless', 'planck', 'ell', 'angstrom',
]);
const ARROW_KEYS = new Set([
  'arrow', 'arrows', 'arrowhead', 'harpoon', 'harpoons',
  'mapsto', 'mapsfrom', 'multimap', 'angzarr',
]);
const RELATION_KEYS = new Set([
  'eq', 'lt', 'gt', 'approx', 'equiv', 'asymp', 'prop', 'prec', 'succ',
  'subset', 'supset', 'in', 'tack', 'models', 'forces', 'parallel', 'perp',
  'divides', 'bowtie', 'join', 'smile', 'frown', 'lat', 'smt', 'original', 'image',
]);
const OPERATOR_KEYS = new Set([
  'plus', 'minus', 'times', 'div', 'dot', 'ast', 'star', 'bullet',
  'compose', 'convolve', 'without', 'smash', 'interleave', 'caret',
  'colon', 'ratio', 'dagger', 'degree', 'percent', 'permille', 'permyriad',
]);
const LOGIC_KEYS = new Set([
  'and', 'or', 'xor', 'not', 'forall', 'exists', 'emptyset', 'nothing',
  'union', 'inter', 'complement', 'top', 'bot', 'because', 'therefore', 'qed',
]);
const CALCULUS_KEYS = new Set([
  'sum', 'product', 'integral', 'partial', 'nabla', 'gradient', 'laplace',
  'infinity', 'oo', 'prime', 'dots',
]);
const LETTER_KEYS = new Set([
  'AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG', 'HH', 'II', 'JJ', 'KK', 'LL', 'MM',
  'NN', 'OO', 'PP', 'QQ', 'RR', 'SS', 'TT', 'UU', 'VV', 'WW', 'XX', 'YY', 'ZZ',
  'Re', 'Im', 'aleph', 'beth', 'gimel', 'daleth', 'sha', 'Sha', 'zero',
  'cc', 'co', 'pee', 'miny', 'tiny',
]);
const ACCENT_KEYS = new Set([
  'acute', 'grave', 'hat', 'tilde', 'macron', 'breve', 'caron', 'diaer',
  'checkmark', 'crossmark', 'ballot', 'refmark', 'section', 'pilcrow',
  'numero', 'copyright', 'copyleft', 'trademark', 'errorbar',
]);
const PUNCT_KEYS = new Set([
  'comma', 'semi', 'excl', 'quest', 'interrobang', 'hyph', 'dash',
  'amp', 'at', 'hash', 'underscore', 'quote', 'spacebar', 'control',
]);
const SHAPE_KEYS = new Set([
  'angle', 'circle', 'square', 'rect', 'triangle', 'diamond', 'lozenge',
  'ellipse', 'parallelogram', 'penta', 'hexa', 'diameter',
]);
const CURRENCY_KEYS = new Set([
  'dollar', 'euro', 'pound', 'yen', 'yuan', 'cent', 'won', 'rupee', 'ruble',
  'bitcoin', 'currency', 'afghani', 'baht', 'cedi', 'dong', 'dram', 'guarani',
  'hryvnia', 'kip', 'lari', 'lira', 'manat', 'naira', 'pataca', 'peso', 'riel',
  'riyal', 'shekel', 'taka', 'taman', 'tenge', 'togrog', 'dorome', 'som',
]);

function categorizeBaseKey(baseKey) {
  if (CONTROL_KEYS.has(baseKey)) return 'control';
  if (baseKey === 'space') return 'space';
  if (DELIMITER_KEYS.has(baseKey)) return 'delimiters';
  if (GREEK_KEYS.has(baseKey)) return 'greek';
  if (ARROW_KEYS.has(baseKey)) return 'arrows';
  if (RELATION_KEYS.has(baseKey)) return 'relations';
  if (OPERATOR_KEYS.has(baseKey)) return 'operators';
  if (LOGIC_KEYS.has(baseKey)) return 'logic';
  if (CALCULUS_KEYS.has(baseKey)) return 'calculus';
  if (LETTER_KEYS.has(baseKey)) return 'letters';
  if (ACCENT_KEYS.has(baseKey)) return 'accents';
  if (PUNCT_KEYS.has(baseKey)) return 'punctuation';
  if (SHAPE_KEYS.has(baseKey)) return 'shapes';
  if (CURRENCY_KEYS.has(baseKey)) return 'currency';
  return 'misc';
}

const DISPLAY_LABELS = {
  lrm: 'lrm',
  rlm: 'rlm',
  wj: 'wj',
  zwj: 'zwj',
  zwnj: 'zwnj',
  zws: 'zwsp',
  space: '␣',
  'space.nobreak': 'nbsp',
  'space.nobreak.narrow': 'nnbsp',
  'space.en': 'ensp',
  'space.quad': 'emsp',
  'space.third': '⅓emsp',
  'space.quarter': '¼emsp',
  'space.sixth': '⅙emsp',
  'space.med': 'mmsp',
  'space.fig': 'numsp',
  'space.punct': 'punctsp',
  'space.thin': 'thinsp',
  'space.hair': 'hairsp',
};

const SHORTHANDS = {
  'arrow.r': '->',
  'arrow.l': '<-',
  'arrow.r.double': '=>',
  'arrow.l.r': '<->',
  'arrow.l.r.double': '<=>',
  'arrow.r.bar': '|->',
  'arrow.r.long': '-->',
  'arrow.l.long': '<--',
  'arrow.r.double.long': '==>',
  'lt.eq': '<=',
  'gt.eq': '>=',
  'eq.not': '!=',
  'lt.double': '<<',
  'gt.double': '>>',
  'lt.triple': '<<<',
  'gt.triple': '>>>',
  'dots.h': '...',
  'tilde.op': '~',
  minus: '-',
  'plus.minus': '+-',
  'minus.plus': '-+',
  infinity: 'oo',
  'colon.eq': ':=',
  'eq.colon': '=:',
  'colon.double.eq': '::=',
  'dash.en': '--',
  'dash.em': '---',
  'tilde.equiv': '~=',
  'bar.v.double': '||',
  'bracket.l.double': '[|',
  'bracket.r.double': '|]',
};

const SPACE_ORDER = [
  'space',
  'space.nobreak',
  'space.nobreak.narrow',
  'space.en',
  'space.quad',
  'space.third',
  'space.quarter',
  'space.sixth',
  'space.med',
  'space.fig',
  'space.punct',
  'space.thin',
  'space.hair',
];

const rows = [];
const seenNames = new Set();

for (const [baseKey, reprStr] of pairs) {
  const category = categorizeBaseKey(baseKey);
  const variants = parseSymbolRepr(baseKey, reprStr);
  for (const item of variants) {
    if (seenNames.has(item.name)) continue;
    seenNames.add(item.name);
    const label = DISPLAY_LABELS[item.name] ?? '';
    const shorthand = SHORTHANDS[item.name] ?? '';
    if (shorthand) {
      rows.push([item.name, item.value, category, label, shorthand]);
    } else if (label) {
      rows.push([item.name, item.value, category, label]);
    } else {
      rows.push([item.name, item.value, category]);
    }
  }
}

// Keep deterministic, screenshot-friendly order for control & space
rows.sort((a, b) => {
  if (a[2] === 'space' && b[2] === 'space') {
    const ia = SPACE_ORDER.indexOf(a[0]);
    const ib = SPACE_ORDER.indexOf(b[0]);
    if (ia !== -1 || ib !== -1) {
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    }
  }
  return 0;
});

const fileHeader = `// Auto-generated by scripts/generate-typst-symbols.mjs from Typst dictionary(sym).
// Tuple format: [name, value, category, displayLabel?, shorthand?]
export type RawTypstSymbolTuple =
  | readonly [string, string, string]
  | readonly [string, string, string, string]
  | readonly [string, string, string, string, string];

export const TYPST_SYMBOLS_RAW: readonly RawTypstSymbolTuple[] = ${JSON.stringify(rows, null, 2)};
`;

fs.writeFileSync(outPath, fileHeader, 'utf-8');
console.log(`Generated ${rows.length} Typst symbols -> ${path.relative(rootDir, outPath)}`);
