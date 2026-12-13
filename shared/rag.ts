import type {
  BacklinkOccurrence,
  NoteRecord,
  RagChunk,
  RagSearchHit,
  SketchDocument,
  SketchElement,
} from './types';
import { extractWikilinks, resolveWikilinkTarget } from './wikilink';

export function tokenizeForRag(text: string): string[] {
  const tokens: string[] = [];
  const lower = text.toLowerCase();

  // ASCII words / numbers
  const asciiMatches = lower.match(/[a-z0-9_]+/g);
  if (asciiMatches) {
    for (const w of asciiMatches) {
      if (w.length >= 1) tokens.push(w);
    }
  }

  // CJK unigrams and bigrams
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length; i++) {
        tokens.push(run[i]);
        if (i + 1 < run.length) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  return tokens;
}

export function hashStringFNV1a(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function fnv1aWithSeed(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function buildIdfMap(docTokenLists: string[][]): Record<string, number> {
  const totalDocs = Math.max(1, docTokenLists.length);
  const df: Record<string, number> = {};

  for (const tokens of docTokenLists) {
    const seen = new Set<string>();
    for (const t of tokens) {
      if (!seen.has(t)) {
        seen.add(t);
        df[t] = (df[t] ?? 0) + 1;
      }
    }
  }

  const idf: Record<string, number> = {};
  for (const [term, count] of Object.entries(df)) {
    idf[term] = Math.log(1 + (totalDocs - count + 0.5) / (count + 0.5));
  }
  return idf;
}

export function buildLocalVector(
  tokens: string[],
  idf: Record<string, number>,
  dim = 256
): number[] {
  const vec = new Array<number>(dim).fill(0);
  if (tokens.length === 0) return vec;

  const tf: Record<string, number> = {};
  for (const t of tokens) {
    tf[t] = (tf[t] ?? 0) + 1;
  }

  for (const [term, freq] of Object.entries(tf)) {
    const weight = (1 + Math.log(freq)) * (idf[term] ?? 1.0);
    const idx = fnv1aWithSeed(term, 2166136261) % dim;
    const sign = (fnv1aWithSeed(term, 374761393) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  }

  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < dim; i++) {
      vec[i] = Number((vec[i] / norm).toFixed(6));
    }
  }

  return vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export interface ChunkInput {
  note: NoteRecord;
  content: string;
  allRelPaths: string[];
  backlinks: BacklinkOccurrence[];
}

export function chunkTypstNote(input: ChunkInput): Array<
  Omit<RagChunk, 'vector' | 'embeddingSource'>
> {
  const { note, content, allRelPaths, backlinks } = input;
  const lines = content.split(/\r?\n/);

  const incomingLinks = Array.from(
    new Set(backlinks.map((b) => b.sourceRelPath))
  );
  const noteOutgoingAll = Array.from(
    new Set(
      note.outgoingLinks
        .map((l) => l.resolvedRelPath)
        .filter((p): p is string => Boolean(p))
    )
  );

  // Split into heading sections first
  interface Section {
    heading: string;
    startLine: number;
    endLine: number;
    text: string;
  }

  const sections: Section[] = [];
  let curHeading = note.title || note.name;
  let curLines: string[] = [];
  let curStart = 1;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const hMatch = /^\s*(=+)\s+(.+?)\s*$/.exec(lineText);
    if (hMatch) {
      if (curLines.some((l) => l.trim().length > 0)) {
        sections.push({
          heading: curHeading,
          startLine: curStart,
          endLine: i,
          text: curLines.join('\n').trim(),
        });
      }
      curHeading = hMatch[2].replace(/\s*<[^>\s]+>\s*$/, '').trim();
      curLines = [lineText];
      curStart = i + 1;
    } else {
      curLines.push(lineText);
    }
  }

  if (curLines.some((l) => l.trim().length > 0)) {
    sections.push({
      heading: curHeading,
      startLine: curStart,
      endLine: lines.length,
      text: curLines.join('\n').trim(),
    });
  }

  if (sections.length === 0) {
    sections.push({
      heading: note.title || note.name,
      startLine: 1,
      endLine: Math.max(1, lines.length),
      text: content.trim() || note.name,
    });
  }

  // Sub-split oversized sections (>550 chars) along blank lines / line groups
  const maxChunkChars = 550;
  const chunks: Array<Omit<RagChunk, 'vector' | 'embeddingSource'>> = [];
  let seq = 0;

  const emitChunk = (
    heading: string,
    startLine: number,
    endLine: number,
    text: string
  ) => {
    const cleanText = text.trim();
    if (!cleanText) return;
    const chunkLinks = extractWikilinks(cleanText)
      .map((l) => resolveWikilinkTarget(l.target, note.relPath, allRelPaths))
      .filter((p): p is string => Boolean(p));

    const outgoingLinks = Array.from(
      new Set([...chunkLinks, ...noteOutgoingAll])
    );

    const id = `${note.relPath}#${seq++}`;
    chunks.push({
      id,
      noteRelPath: note.relPath,
      noteName: note.name,
      noteTitle: note.title,
      heading,
      startLine,
      endLine,
      text: cleanText,
      outgoingLinks,
      incomingLinks,
      contentHash: hashStringFNV1a(`${note.relPath}|${heading}|${cleanText}`),
    });
  };

  for (const sec of sections) {
    if (sec.text.length <= maxChunkChars) {
      emitChunk(sec.heading, sec.startLine, sec.endLine, sec.text);
      continue;
    }

    const secLines = sec.text.split(/\r?\n/);
    let buf: string[] = [];
    let bufStart = sec.startLine;

    for (let i = 0; i < secLines.length; i++) {
      buf.push(secLines[i]);
      const joined = buf.join('\n');
      const isBlank = secLines[i].trim() === '';
      if (
        (joined.length >= maxChunkChars && isBlank) ||
        joined.length >= maxChunkChars + 180
      ) {
        emitChunk(sec.heading, bufStart, sec.startLine + i, joined);
        buf = [];
        bufStart = sec.startLine + i + 1;
      }
    }
    if (buf.length > 0 && buf.some((l) => l.trim().length > 0)) {
      emitChunk(sec.heading, bufStart, sec.endLine, buf.join('\n'));
    }
  }

  return chunks;
}

export function rankRagChunks(
  query: string,
  chunks: RagChunk[],
  idf: Record<string, number>,
  options: {
    topK?: number;
    includeLinkedNeighbors?: boolean;
    queryEmbedding?: number[];
  } = {}
): RagSearchHit[] {
  const topK = options.topK ?? 8;
  const includeLinkedNeighbors = options.includeLinkedNeighbors ?? true;
  const queryTokens = tokenizeForRag(query);
  if (queryTokens.length === 0 && !options.queryEmbedding) return [];

  const localQueryVec = buildLocalVector(queryTokens, idf);

  // Average chunk token length for BM25 length normalization
  const chunkTokenCache = chunks.map((c) => {
    const combined = `${c.noteName} ${c.heading} ${c.text}`;
    return tokenizeForRag(combined);
  });
  const avgLen =
    chunkTokenCache.reduce((acc, t) => acc + t.length, 0) /
    Math.max(1, chunkTokenCache.length);

  const k1 = 1.4;
  const b = 0.65;
  const uniqueQueryTerms = Array.from(new Set(queryTokens));

  const scored = chunks.map((chunk, idx) => {
    const tokens = chunkTokenCache[idx];
    const tf: Record<string, number> = {};
    for (const t of tokens) tf[t] = (tf[t] ?? 0) + 1;

    let bm25 = 0;
    for (const term of uniqueQueryTerms) {
      const f = tf[term] ?? 0;
      if (f === 0) continue;
      const termIdf = idf[term] ?? 0.8;
      bm25 +=
        (termIdf * (f * (k1 + 1))) /
        (f + k1 * (1 - b + b * (tokens.length / Math.max(1, avgLen))));
    }

    // Normalize lexical score smoothly to [0, 1)
    const lexicalScore = bm25 / (bm25 + 4);

    let vectorScore = 0;
    if (
      options.queryEmbedding &&
      chunk.embeddingSource === 'api' &&
      chunk.vector.length === options.queryEmbedding.length
    ) {
      vectorScore = Math.max(0, cosineSimilarity(options.queryEmbedding, chunk.vector));
    } else {
      vectorScore = Math.max(0, cosineSimilarity(localQueryVec, chunk.vector));
    }

    // Direct match bonus if query explicitly mentions note name/heading
    const qLower = query.trim().toLowerCase();
    const titleHit =
      qLower.length >= 2 &&
      (chunk.noteName.toLowerCase().includes(qLower) ||
        chunk.heading.toLowerCase().includes(qLower))
        ? 0.15
        : 0;

    const baseScore = 0.55 * lexicalScore + 0.45 * vectorScore + titleHit;

    return {
      chunk,
      baseScore,
      lexicalScore,
      vectorScore,
    };
  });

  // Identify top seed notes for GraphRAG bidirectional neighbor expansion
  const noteBestScore = new Map<string, { score: number; noteName: string }>();
  for (const item of scored) {
    if (item.baseScore <= 0.08) continue;
    const prev = noteBestScore.get(item.chunk.noteRelPath);
    if (!prev || item.baseScore > prev.score) {
      noteBestScore.set(item.chunk.noteRelPath, {
        score: item.baseScore,
        noteName: item.chunk.noteName,
      });
    }
  }

  const seedNotes = Array.from(noteBestScore.entries())
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 3);

  const hits: RagSearchHit[] = scored.map((item) => {
    let graphBoost = 0;
    let viaLinkedFrom: string | null = null;

    if (includeLinkedNeighbors && seedNotes.length > 0) {
      for (const [seedRelPath, seedInfo] of seedNotes) {
        if (seedRelPath === item.chunk.noteRelPath) continue;
        const isNeighbor =
          item.chunk.incomingLinks.includes(seedRelPath) ||
          item.chunk.outgoingLinks.includes(seedRelPath);
        if (isNeighbor) {
          const boost = Math.min(0.24, seedInfo.score * 0.35);
          if (boost > graphBoost) {
            graphBoost = boost;
            viaLinkedFrom = seedInfo.noteName;
          }
        }
      }
    }

    const { vector: _omit, ...chunkWithoutVec } = item.chunk;
    return {
      chunk: chunkWithoutVec,
      score: item.baseScore + graphBoost,
      lexicalScore: item.lexicalScore,
      vectorScore: item.vectorScore,
      graphBoost,
      viaLinkedFrom,
    };
  });

  return hits
    .filter((h) => h.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function freehandPointsToSvgPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.1).toFixed(1)} ${(p.y + 0.1).toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = ((points[i].x + points[i + 1].x) / 2).toFixed(1);
    const my = ((points[i].y + points[i + 1].y) / 2).toFixed(1);
    d += ` Q ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)} ${mx} ${my}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function renderSketchElementToSvg(el: SketchElement): string {
  const color = escapeXml(el.color);
  const sw = el.strokeWidth;
  const op = el.opacity;

  if (el.tool === 'pen' || el.tool === 'highlighter') {
    const d = freehandPointsToSvgPath(el.points);
    if (!d) return '';
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`;
  }

  if (el.tool === 'line' || el.tool === 'arrow') {
    if (el.points.length < 2) return '';
    const p0 = el.points[0];
    const p1 = el.points[el.points.length - 1];
    const lineTag = `<line x1="${p0.x.toFixed(1)}" y1="${p0.y.toFixed(1)}" x2="${p1.x.toFixed(1)}" y2="${p1.y.toFixed(1)}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" opacity="${op}"/>`;
    if (el.tool === 'line') return lineTag;

    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const headLen = Math.max(10, sw * 3.2);
    const ax1 = p1.x - Math.cos(angle - 0.45) * headLen;
    const ay1 = p1.y - Math.sin(angle - 0.45) * headLen;
    const ax2 = p1.x - Math.cos(angle + 0.45) * headLen;
    const ay2 = p1.y - Math.sin(angle + 0.45) * headLen;
    const headTag = `<polyline points="${ax1.toFixed(1)},${ay1.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)} ${ax2.toFixed(1)},${ay2.toFixed(1)}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`;
    return lineTag + headTag;
  }

  if (el.tool === 'rect') {
    if (el.points.length < 2) return '';
    const p0 = el.points[0];
    const p1 = el.points[el.points.length - 1];
    const x = Math.min(p0.x, p1.x);
    const y = Math.min(p0.y, p1.y);
    const w = Math.abs(p1.x - p0.x);
    const h = Math.abs(p1.y - p0.y);
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="none" stroke="${color}" stroke-width="${sw}" opacity="${op}"/>`;
  }

  if (el.tool === 'ellipse') {
    if (el.points.length < 2) return '';
    const p0 = el.points[0];
    const p1 = el.points[el.points.length - 1];
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const rx = Math.abs(p1.x - p0.x) / 2;
    const ry = Math.abs(p1.y - p0.y) / 2;
    return `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="none" stroke="${color}" stroke-width="${sw}" opacity="${op}"/>`;
  }

  if (el.tool === 'text' && el.text && el.points.length > 0) {
    const p = el.points[0];
    const fontSize = Math.max(14, sw * 4.5);
    return `<text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" fill="${color}" font-family="Microsoft YaHei, Segoe UI, sans-serif" font-size="${fontSize}" opacity="${op}">${escapeXml(el.text)}</text>`;
  }

  return '';
}

export function renderSketchToSvg(doc: SketchDocument): string {
  const bgRect =
    doc.background === 'white'
      ? `<rect width="${doc.width}" height="${doc.height}" fill="#ffffff"/>`
      : doc.background === 'dark'
        ? `<rect width="${doc.width}" height="${doc.height}" fill="#1e1e1e"/>`
        : '';

  const body = doc.elements.map(renderSketchElementToSvg).filter(Boolean).join('\n  ');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${doc.width} ${doc.height}" width="${doc.width}" height="${doc.height}">`,
    bgRect ? `  ${bgRect}` : '',
    body ? `  ${body}` : '',
    '</svg>',
  ]
    .filter(Boolean)
    .join('\n');
}
