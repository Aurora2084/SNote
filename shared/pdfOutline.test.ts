import { describe, expect, it } from 'vitest';
import {
  collectCollapsibleIds,
  collectInitiallyCollapsedIds,
  countOutlineItems,
  filterOutlineItems,
  findActiveOutlineId,
  normalizePdfOutline,
  resolveOutlineDestination,
  type PdfOutlineDocLike,
  type RawPdfOutlineNode,
} from './pdfOutline';

describe('pdfOutline utilities', () => {
  const sampleRaw: RawPdfOutlineNode[] = [
    {
      title: '  Chapter 1   Introduction  ',
      bold: true,
      dest: 'ch1',
      count: 2,
      items: [
        {
          title: '1.1 Motivation',
          italic: true,
          dest: [{ num: 10, gen: 0 }, { name: 'XYZ' }, 0, 720, null],
          items: [],
        },
        {
          title: '   ',
          dest: [{ num: 11, gen: 0 }, { name: 'Fit' }],
          items: [],
        },
      ],
    },
    {
      title: 'Chapter 2 Methods',
      count: -1,
      dest: [{ num: 20, gen: 0 }, { name: 'FitH' }, 650],
      items: [
        {
          title: '2.1 Experimental Setup',
          dest: [{ num: 21, gen: 0 }, { name: 'FitR' }, 10, 20, 300, 540],
          items: [],
        },
      ],
    },
    {
      title: 'External Reference',
      url: 'https://example.org/paper',
      dest: null,
      items: [],
    },
  ];

  it('normalizes raw outline nodes with stable IDs, fallback titles, and flags', () => {
    expect(normalizePdfOutline(null)).toEqual([]);
    expect(normalizePdfOutline(undefined)).toEqual([]);
    expect(normalizePdfOutline([])).toEqual([]);

    const normalized = normalizePdfOutline(sampleRaw);
    expect(normalized).toHaveLength(3);
    expect(normalized[0]).toMatchObject({
      id: '0',
      title: 'Chapter 1 Introduction',
      bold: true,
      italic: false,
      initiallyCollapsed: false,
      url: null,
    });
    expect(normalized[0].items[0]).toMatchObject({
      id: '0.0',
      title: '1.1 Motivation',
      italic: true,
    });
    expect(normalized[0].items[1]).toMatchObject({
      id: '0.1',
      title: '(无标题)',
    });
    expect(normalized[1]).toMatchObject({
      id: '1',
      initiallyCollapsed: true,
    });
    expect(normalized[2]).toMatchObject({
      id: '2',
      url: 'https://example.org/paper',
      dest: null,
    });
  });

  it('counts items and collects collapsible / initially collapsed IDs', () => {
    const normalized = normalizePdfOutline(sampleRaw);
    expect(countOutlineItems(normalized)).toBe(6);
    expect(collectCollapsibleIds(normalized)).toEqual(['0', '1']);
    expect(Array.from(collectInitiallyCollapsedIds(normalized))).toEqual(['1']);
  });

  it('resolves named, explicit, and numeric destinations cleanly', async () => {
    const mockDoc: PdfOutlineDocLike = {
      numPages: 12,
      async getDestination(id: string) {
        if (id === 'ch1') {
          return [{ num: 1, gen: 0 }, { name: 'XYZ' }, 72, 700, 0];
        }
        return null;
      },
      async getPageIndex(ref) {
        if (ref.num === 1) return 0;
        if (ref.num === 10) return 1;
        if (ref.num === 20) return 4;
        if (ref.num === 21) return 5;
        if (ref.num === 999) return 99;
        throw new Error('Unknown ref');
      },
    };

    expect(await resolveOutlineDestination(mockDoc, 'ch1')).toEqual({
      pageNumber: 1,
      topPdfY: 700,
    });
    expect(
      await resolveOutlineDestination(mockDoc, [
        { num: 20, gen: 0 },
        { name: 'FitH' },
        650,
      ])
    ).toEqual({
      pageNumber: 5,
      topPdfY: 650,
    });
    expect(
      await resolveOutlineDestination(mockDoc, [
        { num: 21, gen: 0 },
        { name: 'FitR' },
        10,
        20,
        300,
        540,
      ])
    ).toEqual({
      pageNumber: 6,
      topPdfY: 540,
    });
    expect(
      await resolveOutlineDestination(mockDoc, [{ num: 10, gen: 0 }, { name: 'Fit' }])
    ).toEqual({
      pageNumber: 2,
      topPdfY: null,
    });
    expect(await resolveOutlineDestination(mockDoc, [3, 'XYZ', 0, 500, null])).toEqual({
      pageNumber: 4,
      topPdfY: 500,
    });

    // Edge & error cases
    expect(await resolveOutlineDestination(mockDoc, null)).toBeNull();
    expect(await resolveOutlineDestination(mockDoc, 'missing')).toBeNull();
    expect(
      await resolveOutlineDestination(mockDoc, [{ num: 999, gen: 0 }, { name: 'Fit' }])
    ).toBeNull();
    expect(
      await resolveOutlineDestination(mockDoc, [{ num: 404, gen: 0 }, { name: 'Fit' }])
    ).toBeNull();
  });

  it('filters outline items while preserving ancestors and matching subtrees', () => {
    const normalized = normalizePdfOutline(sampleRaw);

    expect(filterOutlineItems(normalized, '   ')).toBe(normalized);

    const leafMatch = filterOutlineItems(normalized, 'experimental');
    expect(leafMatch).toHaveLength(1);
    expect(leafMatch[0].id).toBe('1');
    expect(leafMatch[0].items.map((c) => c.id)).toEqual(['1.0']);

    const parentMatch = filterOutlineItems(normalized, 'CHAPTER 1');
    expect(parentMatch).toHaveLength(1);
    expect(parentMatch[0].id).toBe('0');
    expect(parentMatch[0].items).toHaveLength(2);
  });

  it('finds active outline item for current page', () => {
    const normalized = normalizePdfOutline(sampleRaw);
    const pageMap: Record<string, number | null> = {
      '0': 1,
      '0.0': 2,
      '0.1': null,
      '1': 5,
      '1.0': 6,
    };

    expect(findActiveOutlineId(normalized, pageMap, 1)).toBe('0');
    expect(findActiveOutlineId(normalized, pageMap, 3)).toBe('0.0');
    expect(findActiveOutlineId(normalized, pageMap, 5)).toBe('1');
    expect(findActiveOutlineId(normalized, pageMap, 9)).toBe('1.0');
    expect(findActiveOutlineId(normalized, { '0': 3 }, 1)).toBeNull();
  });
});
