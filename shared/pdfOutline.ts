export interface PdfPageRefLike {
  num: number;
  gen: number;
}

export interface RawPdfOutlineNode {
  title: string;
  bold?: boolean;
  italic?: boolean;
  dest?: string | unknown[] | null;
  url?: string | null;
  count?: number;
  items?: RawPdfOutlineNode[];
}

export interface PdfOutlineItem {
  id: string;
  title: string;
  bold: boolean;
  italic: boolean;
  dest: string | unknown[] | null;
  url: string | null;
  initiallyCollapsed: boolean;
  items: PdfOutlineItem[];
}

export interface PdfDestinationTarget {
  pageNumber: number;
  topPdfY: number | null;
}

export interface PdfOutlineDocLike {
  numPages: number;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: PdfPageRefLike): Promise<number>;
}

/**
 * Normalize raw PDF.js outline nodes into stable tree items with unique IDs.
 */
export function normalizePdfOutline(
  raw: RawPdfOutlineNode[] | null | undefined,
  prefix = ''
): PdfOutlineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((node, index) => {
    const id = prefix ? `${prefix}.${index}` : String(index);
    const cleanedTitle = (node?.title ?? '').replace(/\s+/g, ' ').trim();
    const rawUrl = typeof node?.url === 'string' && node.url.trim() ? node.url : null;
    return {
      id,
      title: cleanedTitle || '(无标题)',
      bold: Boolean(node?.bold),
      italic: Boolean(node?.italic),
      dest: node?.dest ?? null,
      url: rawUrl,
      initiallyCollapsed: typeof node?.count === 'number' && node.count < 0,
      items: normalizePdfOutline(node?.items, id),
    };
  });
}

/**
 * Count total outline items across all depths.
 */
export function countOutlineItems(items: PdfOutlineItem[]): number {
  let total = 0;
  for (const item of items) {
    total += 1 + countOutlineItems(item.items);
  }
  return total;
}

/**
 * Flatten an outline tree in pre-order traversal.
 */
export function flattenOutlineItems(items: PdfOutlineItem[]): PdfOutlineItem[] {
  const flat: PdfOutlineItem[] = [];
  const visit = (nodes: PdfOutlineItem[]) => {
    for (const node of nodes) {
      flat.push(node);
      if (node.items.length > 0) visit(node.items);
    }
  };
  visit(items);
  return flat;
}

/**
 * Collect IDs of all outline nodes that have children.
 */
export function collectCollapsibleIds(items: PdfOutlineItem[]): string[] {
  const ids: string[] = [];
  const visit = (nodes: PdfOutlineItem[]) => {
    for (const node of nodes) {
      if (node.items.length > 0) {
        ids.push(node.id);
        visit(node.items);
      }
    }
  };
  visit(items);
  return ids;
}

/**
 * Collect IDs of outline nodes marked initially collapsed in the PDF.
 */
export function collectInitiallyCollapsedIds(items: PdfOutlineItem[]): Set<string> {
  const collapsed = new Set<string>();
  const visit = (nodes: PdfOutlineItem[]) => {
    for (const node of nodes) {
      if (node.items.length > 0) {
        if (node.initiallyCollapsed) {
          collapsed.add(node.id);
        }
        visit(node.items);
      }
    }
  };
  visit(items);
  return collapsed;
}

/**
 * Extract the vertical PDF coordinate (top Y in PDF user space) from an explicit destination array.
 */
export function extractTopPdfY(explicitDest: unknown[]): number | null {
  const typeEntry = explicitDest[1];
  const destType =
    typeof typeEntry === 'string'
      ? typeEntry
      : typeEntry &&
          typeof typeEntry === 'object' &&
          'name' in typeEntry &&
          typeof (typeEntry as { name?: unknown }).name === 'string'
        ? (typeEntry as { name: string }).name
        : null;

  if (!destType) return null;

  let rawTop: unknown = null;
  if (destType === 'XYZ') {
    rawTop = explicitDest[3];
  } else if (destType === 'FitH' || destType === 'FitBH') {
    rawTop = explicitDest[2];
  } else if (destType === 'FitR') {
    rawTop = explicitDest[5];
  }

  return typeof rawTop === 'number' && Number.isFinite(rawTop) ? rawTop : null;
}

/**
 * Resolve a PDF outline destination (named or explicit array) into a 1-based page number and optional top Y.
 */
export async function resolveOutlineDestination(
  doc: PdfOutlineDocLike,
  dest: string | unknown[] | null
): Promise<PdfDestinationTarget | null> {
  if (!dest) return null;
  try {
    const explicitDest =
      typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicitDest) || explicitDest.length === 0) {
      return null;
    }

    const ref = explicitDest[0];
    let pageIndex: number;
    if (typeof ref === 'number') {
      pageIndex = ref;
    } else if (
      ref &&
      typeof ref === 'object' &&
      'num' in ref &&
      'gen' in ref &&
      typeof (ref as { num?: unknown }).num === 'number' &&
      typeof (ref as { gen?: unknown }).gen === 'number'
    ) {
      pageIndex = await doc.getPageIndex(ref as PdfPageRefLike);
    } else {
      return null;
    }

    const pageNumber = pageIndex + 1;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > doc.numPages) {
      return null;
    }

    return {
      pageNumber,
      topPdfY: extractTopPdfY(explicitDest),
    };
  } catch {
    return null;
  }
}

/**
 * Filter an outline tree by search query, preserving matching ancestors and subtrees.
 */
export function filterOutlineItems(
  items: PdfOutlineItem[],
  query: string
): PdfOutlineItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;

  const filterNodes = (nodes: PdfOutlineItem[]): PdfOutlineItem[] => {
    const result: PdfOutlineItem[] = [];
    for (const item of nodes) {
      const titleMatches = item.title.toLowerCase().includes(q);
      const filteredChildren = filterNodes(item.items);
      if (titleMatches) {
        result.push({
          ...item,
          items: filteredChildren.length > 0 ? filteredChildren : item.items,
        });
      } else if (filteredChildren.length > 0) {
        result.push({
          ...item,
          items: filteredChildren,
        });
      }
    }
    return result;
  };

  return filterNodes(items);
}

/**
 * Find the last outline item in pre-order whose resolved page is at or before currentPage.
 */
export function findActiveOutlineId(
  items: PdfOutlineItem[],
  pageMap: Record<string, number | null | undefined>,
  currentPage: number
): string | null {
  let activeId: string | null = null;
  const visit = (nodes: PdfOutlineItem[]) => {
    for (const node of nodes) {
      const page = pageMap[node.id];
      if (typeof page === 'number' && page > 0 && page <= currentPage) {
        activeId = node.id;
      }
      if (node.items.length > 0) {
        visit(node.items);
      }
    }
  };
  visit(items);
  return activeId;
}
