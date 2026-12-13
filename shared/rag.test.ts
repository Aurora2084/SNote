import { describe, expect, it } from 'vitest';
import type { NoteRecord, SketchDocument } from './types';
import {
  buildIdfMap,
  buildLocalVector,
  chunkTypstNote,
  rankRagChunks,
  renderSketchToSvg,
  tokenizeForRag,
} from './rag';

describe('RAG engine & Sketch SVG renderer', () => {
  it('tokenizes mixed Chinese and ASCII text and chunks notes with bidirectional links', () => {
    const noteA: NoteRecord = {
      relPath: 'A.typ',
      id: 'A',
      name: '量子力学',
      title: '量子力学基础',
      mtime: 1,
      headings: [{ level: 1, text: '量子力学基础', line: 1 }],
      outgoingLinks: [
        {
          raw: '[[线性代数]]',
          target: '线性代数',
          heading: null,
          alias: null,
          displayText: '线性代数',
          start: 10,
          end: 18,
          line: 3,
          col: 1,
          context: '参见 [[线性代数]]',
          resolvedRelPath: 'B.typ',
        },
      ],
    };

    const chunks = chunkTypstNote({
      note: noteA,
      content: '= 量子力学基础\n\n含时薛定谔方程描述量子态演化，参见 [[线性代数]]。\n\n== 算符表示\n\n厄米算符具有实本征值。',
      allRelPaths: ['A.typ', 'B.typ'],
      backlinks: [
        {
          sourceRelPath: 'C.typ',
          sourceName: '笔记C',
          sourceTitle: '笔记C',
          line: 2,
          col: 1,
          context: '[[量子力学]]',
          raw: '[[量子力学]]',
        },
      ],
    });

    expect(chunks.length).toBe(2);
    expect(chunks[0].heading).toBe('量子力学基础');
    expect(chunks[0].outgoingLinks).toContain('B.typ');
    expect(chunks[0].incomingLinks).toContain('C.typ');
    expect(chunks[1].heading).toBe('算符表示');
    expect(tokenizeForRag('薛定谔方程 Hamiltonian')).toContain('hamiltonian');
    expect(tokenizeForRag('薛定谔方程')).toContain('薛定');
  });

  it('boosts linked neighbor notes via GraphRAG expansion', () => {
    const rawChunks = [
      {
        id: 'A.typ#0',
        noteRelPath: 'A.typ',
        noteName: '量子力学',
        noteTitle: '量子力学',
        heading: '薛定谔方程',
        startLine: 1,
        endLine: 4,
        text: '薛定谔方程中的厄米算符性质参见相关笔记。',
        outgoingLinks: ['B.typ'],
        incomingLinks: [],
        contentHash: 'h1',
      },
      {
        id: 'B.typ#0',
        noteRelPath: 'B.typ',
        noteName: '谱定理',
        noteTitle: '谱定理',
        heading: '矩阵对角化',
        startLine: 1,
        endLine: 5,
        text: '有限维内积空间中自伴矩阵可正交对角化且特征值为实数。',
        outgoingLinks: [],
        incomingLinks: ['A.typ'],
        contentHash: 'h2',
      },
      {
        id: 'C.typ#0',
        noteRelPath: 'C.typ',
        noteName: '无关笔记',
        noteTitle: '无关笔记',
        heading: '烹饪记录',
        startLine: 1,
        endLine: 3,
        text: '今天做了一道红烧排骨，味道不错。',
        outgoingLinks: [],
        incomingLinks: [],
        contentHash: 'h3',
      },
    ];

    const tokenLists = rawChunks.map((c) =>
      tokenizeForRag(`${c.noteName} ${c.heading} ${c.text}`)
    );
    const idf = buildIdfMap(tokenLists);
    const chunks = rawChunks.map((c, idx) => ({
      ...c,
      vector: buildLocalVector(tokenLists[idx], idf),
      embeddingSource: 'local' as const,
    }));

    const hits = rankRagChunks('薛定谔方程', chunks, idf, {
      topK: 5,
      includeLinkedNeighbors: true,
    });

    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0].chunk.noteRelPath).toBe('A.typ');
    const neighborHit = hits.find((h) => h.chunk.noteRelPath === 'B.typ');
    expect(neighborHit).toBeDefined();
    expect(neighborHit?.viaLinkedFrom).toBe('量子力学');
    expect(neighborHit?.graphBoost).toBeGreaterThan(0);
  });

  it('serializes SketchDocument into valid standalone SVG with escaped text', () => {
    const doc: SketchDocument = {
      version: 1,
      width: 800,
      height: 600,
      background: 'white',
      updatedAt: 1000,
      elements: [
        {
          id: '1',
          tool: 'pen',
          color: '#7c6af7',
          strokeWidth: 3,
          opacity: 1,
          points: [
            { x: 10, y: 20 },
            { x: 50, y: 80 },
            { x: 120, y: 60 },
          ],
        },
        {
          id: '2',
          tool: 'arrow',
          color: '#ef4444',
          strokeWidth: 4,
          opacity: 1,
          points: [
            { x: 100, y: 100 },
            { x: 240, y: 180 },
          ],
        },
        {
          id: '3',
          tool: 'text',
          color: '#111111',
          strokeWidth: 4,
          opacity: 1,
          points: [{ x: 40, y: 50 }],
          text: 'A < B & C',
        },
      ],
    };

    const svg = renderSketchToSvg(doc);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('<path d="M 10.0 20.0');
    expect(svg).toContain('<polyline points=');
    expect(svg).toContain('A &lt; B &amp; C');
    expect(svg).toContain('</svg>');
  });
});
