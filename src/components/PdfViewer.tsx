import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/web/pdf_viewer.css';
import {
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileOutput,
  Highlighter,
  Maximize2,
  MessageSquarePlus,
  PanelRight,
  Search,
  SquareDashedMousePointer,
  StickyNote,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AnnotationColor, PdfAnnotation, PdfRect } from '../../shared/types';
import {
  collectCollapsibleIds,
  collectInitiallyCollapsedIds,
  countOutlineItems,
  filterOutlineItems,
  findActiveOutlineId,
  flattenOutlineItems,
  normalizePdfOutline,
  resolveOutlineDestination,
  type PdfOutlineItem,
  type RawPdfOutlineNode,
} from '../../shared/pdfOutline';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const COLOR_MAP: Record<
  AnnotationColor,
  { label: string; fill: string; border: string; solid: string }
> = {
  yellow: {
    label: '黄',
    fill: 'rgba(250, 204, 21, 0.34)',
    border: 'rgba(234, 179, 8, 0.85)',
    solid: '#eab308',
  },
  green: {
    label: '绿',
    fill: 'rgba(74, 222, 128, 0.30)',
    border: 'rgba(34, 197, 94, 0.85)',
    solid: '#22c55e',
  },
  blue: {
    label: '蓝',
    fill: 'rgba(96, 165, 250, 0.32)',
    border: 'rgba(59, 130, 246, 0.85)',
    solid: '#3b82f6',
  },
  pink: {
    label: '粉',
    fill: 'rgba(244, 114, 182, 0.32)',
    border: 'rgba(236, 72, 153, 0.85)',
    solid: '#ec4899',
  },
  purple: {
    label: '紫',
    fill: 'rgba(168, 130, 255, 0.34)',
    border: 'rgba(124, 106, 247, 0.90)',
    solid: '#7c6af7',
  },
};

const ALL_COLORS: AnnotationColor[] = ['yellow', 'green', 'blue', 'pink', 'purple'];

type PdfToolMode = 'select' | 'area' | 'note';

interface PdfViewerProps {
  pdfPath: string;
  title: string;
  isVaultFile: boolean;
  onOpenCreatedNote: (relPath: string) => void;
  onNotify: (msg: string) => void;
}

interface SelectionPopoverState {
  page: number;
  rects: PdfRect[];
  selectedText: string;
  clientX: number;
  clientY: number;
}

interface PdfPageViewProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  toolMode: PdfToolMode;
  activeColor: AnnotationColor;
  annotations: PdfAnnotation[];
  selectedAnnotationId: string | null;
  isVisible: boolean;
  registerPageEl: (pageNumber: number, el: HTMLDivElement | null) => void;
  onSelectAnnotation: (id: string) => void;
  onCreateAreaAnnotation: (page: number, rect: PdfRect) => void;
  onCreateNoteAnnotation: (page: number, x: number, y: number) => void;
  onTextSelectionEnd: (page: number, pageEl: HTMLDivElement) => void;
}

function mergeLineRects(rects: PdfRect[]): PdfRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: PdfRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < Math.max(prev.height, r.height) * 0.45 &&
      r.x <= prev.x + prev.width + 0.015
    ) {
      const minX = Math.min(prev.x, r.x);
      const minY = Math.min(prev.y, r.y);
      const maxX = Math.max(prev.x + prev.width, r.x + r.width);
      const maxY = Math.max(prev.y + prev.height, r.y + r.height);
      prev.x = minX;
      prev.y = minY;
      prev.width = maxX - minX;
      prev.height = maxY - minY;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

const PdfPageView: React.FC<PdfPageViewProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  toolMode,
  activeColor,
  annotations,
  selectedAnnotationId,
  isVisible,
  registerPageEl,
  onSelectAnnotation,
  onCreateAreaAnnotation,
  onCreateNoteAnnotation,
  onTextSelectionEnd,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: Math.round(595 * scale),
    height: Math.round(842 * scale),
  });
  const [dragBox, setDragBox] = useState<PdfRect | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  // Measure unscaled page dimensions quickly so placeholder matches exact aspect ratio
  useEffect(() => {
    let cancelled = false;
    void pdfDoc.getPage(pageNumber).then((page: PDFPageProxy) => {
      if (cancelled) return;
      const vp = page.getViewport({ scale });
      setSize({ width: vp.width, height: vp.height });
    });
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNumber, scale]);

  // Render canvas & textLayer when visible
  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    let textLayer: pdfjsLib.TextLayer | null = null;

    const renderPage = async () => {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;

      const viewport = page.getViewport({ scale });
      setSize({ width: viewport.width, height: viewport.height });

      const canvas = canvasRef.current;
      const textDiv = textLayerRef.current;
      if (!canvas || !textDiv) return;

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
      renderTask = page.render({
        canvasContext: ctx,
        viewport,
        transform,
      });

      try {
        await renderTask.promise;
      } catch (err: unknown) {
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          (err as { name: string }).name === 'RenderingCancelledException'
        ) {
          return;
        }
      }
      if (cancelled) return;

      // Render aligned TextLayer
      textDiv.innerHTML = '';
      textDiv.style.setProperty('--scale-factor', String(scale));
      const textContent = await page.getTextContent();
      if (cancelled) return;

      textLayer = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: textDiv,
        viewport,
      });
      await textLayer.render().catch(() => {});
    };

    void renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore
      }
      try {
        textLayer?.cancel();
      } catch {
        // ignore
      }
    };
  }, [pdfDoc, pageNumber, scale, isVisible]);

  const toNormalized = (clientX: number, clientY: number) => {
    const el = wrapperRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (toolMode === 'area') {
      e.preventDefault();
      const pt = toNormalized(e.clientX, e.clientY);
      dragStartRef.current = pt;
      setDragBox({ x: pt.x, y: pt.y, width: 0, height: 0 });
    } else if (toolMode === 'note') {
      // Ignore if clicking an existing pin
      const target = e.target as HTMLElement | null;
      if (target?.closest('.pdf-pin-marker')) return;
      const pt = toNormalized(e.clientX, e.clientY);
      onCreateNoteAnnotation(pageNumber, pt.x, pt.y);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (toolMode !== 'area' || !dragStartRef.current) return;
    const pt = toNormalized(e.clientX, e.clientY);
    const sx = dragStartRef.current.x;
    const sy = dragStartRef.current.y;
    setDragBox({
      x: Math.min(sx, pt.x),
      y: Math.min(sy, pt.y),
      width: Math.abs(pt.x - sx),
      height: Math.abs(pt.y - sy),
    });
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (toolMode === 'area' && dragStartRef.current) {
      const box = dragBox;
      dragStartRef.current = null;
      setDragBox(null);
      if (box && box.width > 0.015 && box.height > 0.012) {
        onCreateAreaAnnotation(pageNumber, box);
      }
      return;
    }

    if (toolMode === 'select' && wrapperRef.current) {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        onTextSelectionEnd(pageNumber, wrapperRef.current);
      } else {
        // Click hit-test on existing highlight rects when not dragging text
        const pt = toNormalized(e.clientX, e.clientY);
        const hit = annotations.find(
          (ann) =>
            ann.kind !== 'note' &&
            ann.rects.some(
              (r) =>
                pt.x >= r.x &&
                pt.x <= r.x + r.width &&
                pt.y >= r.y &&
                pt.y <= r.y + r.height
            )
        );
        if (hit) {
          onSelectAnnotation(hit.id);
        }
      }
    }
  };

  return (
    <div
      ref={(el) => {
        wrapperRef.current = el;
        registerPageEl(pageNumber, el);
      }}
      data-page-number={pageNumber}
      className={`pdf-page-wrapper tool-${toolMode}`}
      style={
        {
          width: size.width,
          height: size.height,
          '--scale-factor': scale,
        } as React.CSSProperties
      }
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
    >
      <canvas ref={canvasRef} className="pdf-page-canvas" />

      <div
        ref={textLayerRef}
        className="textLayer"
        style={{
          pointerEvents: toolMode === 'select' ? 'auto' : 'none',
          userSelect: toolMode === 'select' ? 'text' : 'none',
        }}
      />

      <div className="pdf-annotation-layer">
        {annotations.map((ann) => {
          const palette = COLOR_MAP[ann.color] ?? COLOR_MAP.yellow;
          const isSelected = ann.id === selectedAnnotationId;

          if (ann.kind === 'note') {
            const pt = ann.rects[0];
            if (!pt) return null;
            return (
              <button
                key={ann.id}
                type="button"
                className={`pdf-pin-marker ${isSelected ? 'selected' : ''}`}
                style={{
                  left: `${pt.x * 100}%`,
                  top: `${pt.y * 100}%`,
                  background: palette.solid,
                }}
                title={ann.comment || '便签批注'}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectAnnotation(ann.id);
                }}
              >
                <StickyNote size={12} />
              </button>
            );
          }

          return ann.rects.map((r, idx) => (
            <div
              key={`${ann.id}-${idx}`}
              className={`pdf-annotation-rect ${
                ann.kind === 'area' ? 'kind-area' : 'kind-highlight'
              } ${isSelected ? 'selected' : ''}`}
              style={{
                left: `${r.x * 100}%`,
                top: `${r.y * 100}%`,
                width: `${r.width * 100}%`,
                height: `${r.height * 100}%`,
                background:
                  ann.kind === 'area'
                    ? palette.fill.replace(/0\.3\d/, '0.16')
                    : palette.fill,
                borderColor: isSelected ? 'var(--accent)' : palette.border,
              }}
            />
          ));
        })}

        {dragBox && (
          <div
            className="pdf-annotation-rect kind-area dragging"
            style={{
              left: `${dragBox.x * 100}%`,
              top: `${dragBox.y * 100}%`,
              width: `${dragBox.width * 100}%`,
              height: `${dragBox.height * 100}%`,
              background: COLOR_MAP[activeColor].fill.replace(/0\.3\d/, '0.16'),
              borderColor: COLOR_MAP[activeColor].border,
            }}
          />
        )}
      </div>

      <div className="pdf-page-number-badge">P{pageNumber}</div>
    </div>
  );
};

export const PdfViewer: React.FC<PdfViewerProps> = ({
  pdfPath,
  title,
  isVaultFile,
  onOpenCreatedNote,
  onNotify,
}) => {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.2);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [toolMode, setToolMode] = useState<PdfToolMode>('select');
  const [activeColor, setActiveColor] = useState<AnnotationColor>('yellow');
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [outline, setOutline] = useState<PdfOutlineItem[]>([]);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [outlinePageMap, setOutlinePageMap] = useState<Record<string, number | null>>({});
  const [outlineSearch, setOutlineSearch] = useState('');
  const [collapsedOutlineIds, setCollapsedOutlineIds] = useState<Set<string>>(() => new Set());
  const [selectedOutline, setSelectedOutline] = useState<{ id: string; page: number } | null>(
    null
  );
  const [colorFilter, setColorFilter] = useState<AnnotationColor | 'all'>('all');
  const [annSearch, setAnnSearch] = useState('');
  const [visiblePages, setVisiblePages] = useState<Record<number, boolean>>({ 1: true });
  const [selectionPopover, setSelectionPopover] =
    useState<SelectionPopoverState | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const commentRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());

  const pdfKey = useMemo(
    () => (isVaultFile ? `vault:${pdfPath}` : `abs:${pdfPath}`),
    [pdfPath, isVaultFile]
  );

  // Load PDF document and saved annotations
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;

    setLoading(true);
    setLoadError(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setPageInput('1');
    setSelectedAnnotationId(null);
    setSelectionPopover(null);
    setVisiblePages({ 1: true, 2: true });
    setOutlineSearch('');
    setSelectedOutline(null);
    setCollapsedOutlineIds(new Set());

    const load = async () => {
      try {
        const [bytes, savedAnns] = await Promise.all([
          window.snoteAPI.readPdfFile(pdfPath, isVaultFile),
          window.snoteAPI.getPdfAnnotations(pdfKey),
        ]);
        if (cancelled) return;

        const loadingTask = pdfjsLib.getDocument({
          data: bytes,
          cMapUrl: './pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: './pdfjs/standard_fonts/',
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setAnnotations(savedAnns);
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
  }, [pdfPath, isVaultFile, pdfKey]);

  // Load PDF outline (bookmarks) and resolve target page numbers in background batches
  useEffect(() => {
    if (!pdfDoc) {
      setOutline([]);
      setOutlinePageMap({});
      setOutlineLoading(false);
      setCollapsedOutlineIds(new Set());
      setSelectedOutline(null);
      return;
    }

    let cancelled = false;
    setOutlineLoading(true);
    setOutline([]);
    setOutlinePageMap({});

    const loadOutline = async () => {
      try {
        const rawOutline = await pdfDoc.getOutline().catch(() => null);
        if (cancelled) return;

        const normalized = normalizePdfOutline(
          rawOutline as RawPdfOutlineNode[] | null | undefined
        );
        setOutline(normalized);
        setCollapsedOutlineIds(collectInitiallyCollapsedIds(normalized));
        setOutlineLoading(false);

        const itemsWithDest = flattenOutlineItems(normalized).filter(
          (item) => item.dest !== null
        );
        const batchSize = 20;
        for (let i = 0; i < itemsWithDest.length; i += batchSize) {
          if (cancelled) return;
          const batch = itemsWithDest.slice(i, i + batchSize);
          const resolvedEntries = await Promise.all(
            batch.map(async (item) => {
              const target = await resolveOutlineDestination(pdfDoc, item.dest);
              return [item.id, target ? target.pageNumber : null] as const;
            })
          );
          if (cancelled) return;
          setOutlinePageMap((prev) => {
            const next = { ...prev };
            for (const [id, pageNum] of resolvedEntries) {
              next[id] = pageNum;
            }
            return next;
          });
        }
      } catch {
        if (!cancelled) {
          setOutline([]);
          setOutlineLoading(false);
        }
      }
    };

    void loadOutline();

    return () => {
      cancelled = true;
    };
  }, [pdfDoc]);

  const persistAnnotations = useCallback(
    (updater: (prev: PdfAnnotation[]) => PdfAnnotation[]) => {
      setAnnotations((prev) => {
        const next = updater(prev);
        void window.snoteAPI.savePdfAnnotations(pdfKey, next);
        return next;
      });
    },
    [pdfKey]
  );

  // IntersectionObserver for lazy page rendering & currentPage tracking
  useEffect(() => {
    const root = stageRef.current;
    if (!root || numPages === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const entry of entries) {
            const pAttr = (entry.target as HTMLElement).dataset.pageNumber;
            const pNum = pAttr ? Number.parseInt(pAttr, 10) : 0;
            if (!pNum) continue;
            if (next[pNum] !== entry.isIntersecting) {
              next[pNum] = entry.isIntersecting;
              changed = true;
            }
          }
          return changed ? next : prev;
        });

        // Update currentPage based on most visible entry
        let bestPage = 0;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const pAttr = (entry.target as HTMLElement).dataset.pageNumber;
            const pNum = pAttr ? Number.parseInt(pAttr, 10) : 0;
            if (pNum) {
              bestRatio = entry.intersectionRatio;
              bestPage = pNum;
            }
          }
        }
        if (bestPage > 0) {
          setCurrentPage(bestPage);
          setPageInput(String(bestPage));
        }
      },
      { root, rootMargin: '600px 0px', threshold: [0.05, 0.25, 0.5, 0.75] }
    );

    for (const el of pageElsRef.current.values()) {
      io.observe(el);
    }

    return () => io.disconnect();
  }, [numPages]);

  const registerPageEl = useCallback(
    (pageNumber: number, el: HTMLDivElement | null) => {
      if (el) pageElsRef.current.set(pageNumber, el);
      else pageElsRef.current.delete(pageNumber);
    },
    []
  );

  const scrollToPage = useCallback(
    (pageNumber: number) => {
      const clamped = Math.min(Math.max(1, pageNumber), Math.max(1, numPages));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      const el = pageElsRef.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages]
  );

  const scrollToPagePosition = useCallback(
    async (pageNumber: number, topPdfY: number | null) => {
      const clamped = Math.min(Math.max(1, pageNumber), Math.max(1, numPages));
      setCurrentPage(clamped);
      setPageInput(String(clamped));

      const stage = stageRef.current;
      const el = pageElsRef.current.get(clamped);
      if (topPdfY !== null && pdfDoc && stage && el) {
        try {
          const page = await pdfDoc.getPage(clamped);
          const vp = page.getViewport({ scale: 1 });
          const [, vy] = vp.convertToViewportPoint(0, topPdfY);
          const yRatio = Math.min(1, Math.max(0, vy / vp.height));
          const stageRect = stage.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          const targetTop = Math.max(
            0,
            stage.scrollTop + (elRect.top - stageRect.top) + yRatio * elRect.height - 16
          );
          stage.scrollTo({ top: targetTop, behavior: 'smooth' });
          return;
        } catch {
          // Fall back to standard page scroll below
        }
      }

      scrollToPage(clamped);
    },
    [numPages, pdfDoc, scrollToPage]
  );

  const handleFitWidth = useCallback(async () => {
    if (!pdfDoc || !stageRef.current) return;
    const page = await pdfDoc.getPage(currentPage);
    const vp = page.getViewport({ scale: 1 });
    const availWidth = Math.max(320, stageRef.current.clientWidth - 64);
    const nextScale = Math.min(2.6, Math.max(0.5, availWidth / vp.width));
    setScale(Number(nextScale.toFixed(2)));
  }, [pdfDoc, currentPage]);

  const handleTextSelectionEnd = useCallback(
    (page: number, pageEl: HTMLDivElement) => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
      const selectedText = sel.toString().replace(/\s+/g, ' ').trim();
      if (!selectedText) return;

      const range = sel.getRangeAt(0);
      const pageRect = pageEl.getBoundingClientRect();
      const rawRects = Array.from(range.getClientRects());

      const normalizedRects: PdfRect[] = [];
      for (const r of rawRects) {
        if (r.width < 2 || r.height < 2) continue;
        // Ensure rect falls inside this page element
        if (
          r.bottom < pageRect.top ||
          r.top > pageRect.bottom ||
          r.right < pageRect.left ||
          r.left > pageRect.right
        ) {
          continue;
        }
        const left = Math.max(pageRect.left, r.left);
        const top = Math.max(pageRect.top, r.top);
        const right = Math.min(pageRect.right, r.right);
        const bottom = Math.min(pageRect.bottom, r.bottom);
        normalizedRects.push({
          x: (left - pageRect.left) / pageRect.width,
          y: (top - pageRect.top) / pageRect.height,
          width: (right - left) / pageRect.width,
          height: (bottom - top) / pageRect.height,
        });
      }

      if (normalizedRects.length === 0) return;

      const merged = mergeLineRects(normalizedRects);
      const bound = range.getBoundingClientRect();
      setSelectionPopover({
        page,
        rects: merged,
        selectedText,
        clientX: bound.left + bound.width / 2,
        clientY: Math.max(56, bound.top - 10),
      });
    },
    []
  );

  // Dismiss selection popover on outside mousedown
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.pdf-selection-popover')) return;
      setSelectionPopover(null);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  const createAnnotation = useCallback(
    (params: {
      page: number;
      kind: 'highlight' | 'area' | 'note';
      color: AnnotationColor;
      rects: PdfRect[];
      selectedText: string;
      focusComment?: boolean;
    }) => {
      const now = Date.now();
      const id = `ann_${now}_${Math.random().toString(36).slice(2, 7)}`;
      const nextAnn: PdfAnnotation = {
        id,
        page: params.page,
        kind: params.kind,
        color: params.color,
        rects: params.rects,
        selectedText: params.selectedText,
        comment: '',
        createdAt: now,
        updatedAt: now,
      };

      persistAnnotations((prev) => [...prev, nextAnn]);
      setSelectedAnnotationId(id);
      if (params.focusComment) {
        setInspectorOpen(true);
        setTimeout(() => {
          commentRefs.current.get(id)?.focus();
        }, 40);
      }
      return id;
    },
    [persistAnnotations]
  );

  const handleSelectAnnotation = useCallback((id: string) => {
    setSelectedAnnotationId(id);
    setInspectorOpen(true);
  }, []);

  const handleUpdateComment = useCallback(
    (id: string, comment: string) => {
      persistAnnotations((prev) =>
        prev.map((a) =>
          a.id === id ? { ...a, comment, updatedAt: Date.now() } : a
        )
      );
    },
    [persistAnnotations]
  );

  const handleChangeAnnotationColor = useCallback(
    (id: string, color: AnnotationColor) => {
      persistAnnotations((prev) =>
        prev.map((a) =>
          a.id === id ? { ...a, color, updatedAt: Date.now() } : a
        )
      );
    },
    [persistAnnotations]
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      persistAnnotations((prev) => prev.filter((a) => a.id !== id));
      if (selectedAnnotationId === id) {
        setSelectedAnnotationId(null);
      }
    },
    [persistAnnotations, selectedAnnotationId]
  );

  const formatAnnotationTypstQuote = (ann: PdfAnnotation) => {
    const lines: string[] = [];
    if (ann.selectedText) {
      lines.push(`#quote(attribution: [${title} · 第 ${ann.page} 页])[${ann.selectedText}]`);
    } else {
      lines.push(`*${title} · 第 ${ann.page} 页 (${ann.kind === 'area' ? '区域批注' : '便签'})*`);
    }
    if (ann.comment.trim()) {
      lines.push(`批注：${ann.comment.trim()}`);
    }
    return lines.join('\n\n');
  };

  const handleCopyTypstCitation = (ann: PdfAnnotation) => {
    const snippet = formatAnnotationTypstQuote(ann);
    void navigator.clipboard.writeText(snippet);
    onNotify('已复制 Typst 引用到剪贴板');
  };

  const handleExportAnnotationsToNote = async () => {
    if (annotations.length === 0) {
      onNotify('当前 PDF 暂无批注可导出');
      return;
    }

    const sorted = [...annotations].sort((a, b) => {
      if (a.page !== b.page) return a.page - b.page;
      const ay = a.rects[0]?.y ?? 0;
      const by = b.rects[0]?.y ?? 0;
      return ay - by;
    });

    const grouped = new Map<number, PdfAnnotation[]>();
    for (const ann of sorted) {
      const list = grouped.get(ann.page) ?? [];
      list.push(ann);
      grouped.set(ann.page, list);
    }

    const bodyParts: string[] = [
      `= ${title} — 阅读批注`,
      '',
      `来源 PDF：\`${pdfPath}\``,
      '',
    ];

    for (const [pageNum, list] of grouped.entries()) {
      bodyParts.push(`== 第 ${pageNum} 页`, '');
      for (const ann of list) {
        const tag = COLOR_MAP[ann.color].label;
        if (ann.selectedText) {
          bodyParts.push(`- *[${tag}色高亮]*：${ann.selectedText}`);
        } else {
          bodyParts.push(
            `- *[${tag}色${ann.kind === 'area' ? '框选区域' : '便签'}]*`
          );
        }
        if (ann.comment.trim()) {
          bodyParts.push(`  - 批注：${ann.comment.trim()}`);
        }
        bodyParts.push('');
      }
    }

    const noteName = `${title} - 批注.typ`;
    const created = await window.snoteAPI.createNote(
      noteName,
      bodyParts.join('\n')
    );
    await window.snoteAPI.writeNote(created.relPath, bodyParts.join('\n'));
    onNotify(`已导出批注笔记：${created.relPath}`);
    onOpenCreatedNote(created.relPath);
  };

  const filteredAnnotations = useMemo(() => {
    const q = annSearch.trim().toLowerCase();
    return [...annotations]
      .sort((a, b) => {
        if (a.page !== b.page) return a.page - b.page;
        return (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0);
      })
      .filter((ann) => {
        if (colorFilter !== 'all' && ann.color !== colorFilter) return false;
        if (!q) return true;
        return (
          ann.selectedText.toLowerCase().includes(q) ||
          ann.comment.toLowerCase().includes(q)
        );
      });
  }, [annotations, colorFilter, annSearch]);

  const pageNumbers = useMemo(
    () => Array.from({ length: numPages }, (_, i) => i + 1),
    [numPages]
  );

  const outlineCount = useMemo(() => countOutlineItems(outline), [outline]);
  const collapsibleOutlineIds = useMemo(() => collectCollapsibleIds(outline), [outline]);
  const filteredOutline = useMemo(
    () => filterOutlineItems(outline, outlineSearch),
    [outline, outlineSearch]
  );
  const activeOutlineId = useMemo(() => {
    if (selectedOutline && selectedOutline.page === currentPage) {
      return selectedOutline.id;
    }
    return findActiveOutlineId(outline, outlinePageMap, currentPage);
  }, [selectedOutline, currentPage, outline, outlinePageMap]);

  const toggleOutlineCollapse = useCallback((id: string) => {
    setCollapsedOutlineIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleExpandAllOutline = useCallback(() => {
    setCollapsedOutlineIds(new Set());
  }, []);

  const handleCollapseAllOutline = useCallback(() => {
    setCollapsedOutlineIds(new Set(collapsibleOutlineIds));
  }, [collapsibleOutlineIds]);

  const handleSelectOutlineItem = useCallback(
    async (item: PdfOutlineItem) => {
      if (item.dest !== null && pdfDoc) {
        const target = await resolveOutlineDestination(pdfDoc, item.dest);
        if (target) {
          setOutlinePageMap((prev) => ({
            ...prev,
            [item.id]: target.pageNumber,
          }));
          setSelectedOutline({ id: item.id, page: target.pageNumber });
          void scrollToPagePosition(target.pageNumber, target.topPdfY);
          return;
        }
      }

      if (item.url) {
        void window.snoteAPI.openExternal(item.url);
        return;
      }

      if (item.items.length > 0) {
        toggleOutlineCollapse(item.id);
      }
    },
    [pdfDoc, scrollToPagePosition, toggleOutlineCollapse]
  );

  const renderOutlineNodes = (items: PdfOutlineItem[], depth = 0): React.ReactNode => {
    const isSearching = outlineSearch.trim().length > 0;
    return items.map((item) => {
      const hasChildren = item.items.length > 0;
      const isCollapsed = !isSearching && collapsedOutlineIds.has(item.id);
      const isActive = item.id === activeOutlineId;
      const pageNum = outlinePageMap[item.id];

      return (
        <React.Fragment key={item.id}>
          <div
            role="button"
            tabIndex={0}
            className={`pdf-bookmark-row ${isActive ? 'active' : ''}`}
            style={{ paddingLeft: 8 + Math.min(depth, 6) * 14 }}
            title={item.title}
            onClick={() => void handleSelectOutlineItem(item)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void handleSelectOutlineItem(item);
              }
            }}
          >
            {hasChildren ? (
              <button
                type="button"
                className="pdf-bookmark-toggle"
                title={isCollapsed ? '展开子书签' : '折叠子书签'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleOutlineCollapse(item.id);
                }}
              >
                {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              </button>
            ) : (
              <span className="pdf-bookmark-toggle-spacer" />
            )}

            <span
              className="pdf-bookmark-title"
              style={{
                fontWeight: item.bold ? 600 : undefined,
                fontStyle: item.italic ? 'italic' : undefined,
              }}
            >
              {item.title}
            </span>

            {typeof pageNum === 'number' ? (
              <span className="pdf-bookmark-page">P{pageNum}</span>
            ) : !item.dest && item.url ? (
              <ExternalLink size={11} className="pdf-bookmark-ext" />
            ) : null}
          </div>

          {hasChildren && !isCollapsed && renderOutlineNodes(item.items, depth + 1)}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="pdf-viewer-root">
      <div className="pdf-toolbar">
        <div className="pdf-toolbar-group">
          <button
            type="button"
            className={`pill-btn ${bookmarksOpen ? 'active' : ''}`}
            style={{ height: 24, fontSize: 11, padding: '0 8px' }}
            title="显示/隐藏 PDF 书签"
            onClick={() => setBookmarksOpen((v) => !v)}
          >
            <Bookmark size={12} />
            书签
            {outlineCount > 0 && <span className="badge-count">{outlineCount}</span>}
          </button>

          <button
            className="icon-btn icon-btn-sm"
            disabled={currentPage <= 1}
            title="上一页"
            onClick={() => scrollToPage(currentPage - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          <input
            className="pdf-page-input"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) scrollToPage(parsed);
              }
            }}
            onBlur={() => {
              const parsed = Number.parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) scrollToPage(parsed);
              else setPageInput(String(currentPage));
            }}
          />
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            / {numPages || '-'}
          </span>
          <button
            className="icon-btn icon-btn-sm"
            disabled={currentPage >= numPages}
            title="下一页"
            onClick={() => scrollToPage(currentPage + 1)}
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="pdf-toolbar-group">
          <button
            className="icon-btn icon-btn-sm"
            title="缩小"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))}
          >
            <ZoomOut size={14} />
          </button>
          <span style={{ minWidth: 44, textAlign: 'center', fontSize: 11.5 }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            className="icon-btn icon-btn-sm"
            title="放大"
            onClick={() => setScale((s) => Math.min(3.0, Number((s + 0.15).toFixed(2))))}
          >
            <ZoomIn size={14} />
          </button>
          <button
            className="pill-btn"
            style={{ height: 24, fontSize: 11 }}
            title="适应宽度"
            onClick={() => void handleFitWidth()}
          >
            <Maximize2 size={12} />
            适应宽度
          </button>
        </div>

        <div className="pdf-toolbar-group">
          <div className="segmented" title="批注工具">
            <button
              className={`segmented-btn ${toolMode === 'select' ? 'active' : ''}`}
              onClick={() => setToolMode('select')}
              title="选择文本并划词高亮"
            >
              <Highlighter size={12} />
              划词
            </button>
            <button
              className={`segmented-btn ${toolMode === 'area' ? 'active' : ''}`}
              onClick={() => setToolMode('area')}
              title="在页面上拖拽框选公式或图像区域"
            >
              <SquareDashedMousePointer size={12} />
              框选
            </button>
            <button
              className={`segmented-btn ${toolMode === 'note' ? 'active' : ''}`}
              onClick={() => setToolMode('note')}
              title="点击页面任意位置添加定点便签"
            >
              <StickyNote size={12} />
              便签
            </button>
          </div>

          <div className="pdf-color-picker" title="当前高亮/批注颜色">
            {ALL_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`pdf-color-dot ${activeColor === c ? 'active' : ''}`}
                style={{ background: COLOR_MAP[c].solid }}
                title={`${COLOR_MAP[c].label}色`}
                onClick={() => setActiveColor(c)}
              />
            ))}
          </div>
        </div>

        <div className="pdf-toolbar-group">
          <button
            className="pill-btn"
            style={{ height: 24, fontSize: 11 }}
            onClick={() => void handleExportAnnotationsToNote()}
            title="将此 PDF 的所有高亮与批注导出为一篇新的 Typst 笔记"
          >
            <FileOutput size={12} />
            导出批注笔记
          </button>

          <button
            className={`icon-btn icon-btn-sm ${inspectorOpen ? 'active' : ''}`}
            title="显示/隐藏批注列表"
            onClick={() => setInspectorOpen((v) => !v)}
          >
            <PanelRight size={15} />
          </button>
        </div>
      </div>

      <div className="pdf-body">
        {bookmarksOpen && (
          <aside className="pdf-bookmarks-pane">
            <div className="pdf-bookmarks-header">
              <div className="pdf-bookmarks-header-top">
                <strong>书签 ({outlineCount})</strong>
                {collapsibleOutlineIds.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={handleExpandAllOutline}
                      title="展开全部书签"
                    >
                      展开
                    </button>
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={handleCollapseAllOutline}
                      title="折叠全部书签"
                    >
                      折叠
                    </button>
                  </div>
                )}
              </div>

              <div style={{ position: 'relative', marginTop: 8 }}>
                <input
                  className="search-input"
                  style={{ height: 26, paddingLeft: 26, fontSize: 12 }}
                  placeholder="搜索书签…"
                  value={outlineSearch}
                  onChange={(e) => setOutlineSearch(e.target.value)}
                />
                <Search
                  size={12}
                  style={{
                    position: 'absolute',
                    left: 8,
                    top: 7,
                    color: 'var(--text-faint)',
                  }}
                />
              </div>
            </div>

            <div className="pdf-bookmarks-list">
              {loading || outlineLoading ? (
                <div className="empty-state" style={{ fontSize: 12 }}>
                  正在加载书签…
                </div>
              ) : outline.length === 0 ? (
                <div className="empty-state" style={{ fontSize: 12 }}>
                  当前 PDF 暂无书签目录
                </div>
              ) : filteredOutline.length === 0 ? (
                <div className="empty-state" style={{ fontSize: 12 }}>
                  没有匹配的书签
                </div>
              ) : (
                renderOutlineNodes(filteredOutline)
              )}
            </div>
          </aside>
        )}

        <div className="pdf-stage" ref={stageRef}>
          {loading ? (
            <div className="empty-state">正在加载 PDF 文档…</div>
          ) : loadError ? (
            <div className="empty-state">
              <strong style={{ color: 'var(--danger)' }}>PDF 加载失败</strong>
              <span style={{ fontSize: 12 }}>{loadError}</span>
            </div>
          ) : (
            pdfDoc &&
            pageNumbers.map((pageNumber) => (
              <PdfPageView
                key={pageNumber}
                pdfDoc={pdfDoc}
                pageNumber={pageNumber}
                scale={scale}
                toolMode={toolMode}
                activeColor={activeColor}
                annotations={annotations.filter((a) => a.page === pageNumber)}
                selectedAnnotationId={selectedAnnotationId}
                isVisible={Boolean(visiblePages[pageNumber])}
                registerPageEl={registerPageEl}
                onSelectAnnotation={handleSelectAnnotation}
                onCreateAreaAnnotation={(page, rect) => {
                  createAnnotation({
                    page,
                    kind: 'area',
                    color: activeColor,
                    rects: [rect],
                    selectedText: '',
                    focusComment: true,
                  });
                }}
                onCreateNoteAnnotation={(page, x, y) => {
                  createAnnotation({
                    page,
                    kind: 'note',
                    color: activeColor,
                    rects: [{ x, y, width: 0, height: 0 }],
                    selectedText: '',
                    focusComment: true,
                  });
                }}
                onTextSelectionEnd={handleTextSelectionEnd}
              />
            ))
          )}
        </div>

        {inspectorOpen && (
          <aside className="pdf-annotations-pane">
            <div className="pdf-annotations-header">
              <strong>批注 ({annotations.length})</strong>
              <div style={{ position: 'relative', marginTop: 8 }}>
                <input
                  className="search-input"
                  style={{ height: 26, paddingLeft: 26, fontSize: 12 }}
                  placeholder="搜索高亮摘录或批注…"
                  value={annSearch}
                  onChange={(e) => setAnnSearch(e.target.value)}
                />
                <Search
                  size={12}
                  style={{
                    position: 'absolute',
                    left: 8,
                    top: 7,
                    color: 'var(--text-faint)',
                  }}
                />
              </div>

              <div className="pdf-filter-row">
                <button
                  className={`mini-action-btn ${colorFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setColorFilter('all')}
                >
                  全部
                </button>
                {ALL_COLORS.map((c) => (
                  <button
                    key={c}
                    className={`pdf-color-dot ${colorFilter === c ? 'active' : ''}`}
                    style={{ background: COLOR_MAP[c].solid, width: 14, height: 14 }}
                    title={`筛选${COLOR_MAP[c].label}色`}
                    onClick={() =>
                      setColorFilter((prev) => (prev === c ? 'all' : c))
                    }
                  />
                ))}
              </div>
            </div>

            <div className="pdf-annotations-list">
              {filteredAnnotations.length === 0 ? (
                <div className="empty-state" style={{ fontSize: 12 }}>
                  {annotations.length === 0
                    ? '在左侧划词、框选或点击放置便签即可添加批注'
                    : '没有匹配的批注'}
                </div>
              ) : (
                filteredAnnotations.map((ann) => {
                  const isSelected = ann.id === selectedAnnotationId;
                  const palette = COLOR_MAP[ann.color];
                  return (
                    <div
                      key={ann.id}
                      className={`pdf-ann-card ${isSelected ? 'selected' : ''}`}
                      style={{ borderLeftColor: palette.solid }}
                      onClick={() => {
                        setSelectedAnnotationId(ann.id);
                        scrollToPage(ann.page);
                      }}
                    >
                      <div className="pdf-ann-card-top">
                        <span className="badge-count">
                          P{ann.page} ·{' '}
                          {ann.kind === 'highlight'
                            ? '划词'
                            : ann.kind === 'area'
                              ? '框选'
                              : '便签'}
                        </span>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {ALL_COLORS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              className={`pdf-color-dot ${ann.color === c ? 'active' : ''}`}
                              style={{
                                background: COLOR_MAP[c].solid,
                                width: 10,
                                height: 10,
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleChangeAnnotationColor(ann.id, c);
                              }}
                            />
                          ))}
                          <button
                            className="icon-btn icon-btn-sm"
                            title="复制为 Typst 引用"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopyTypstCitation(ann);
                            }}
                          >
                            <Copy size={12} />
                          </button>
                          <button
                            className="icon-btn icon-btn-sm"
                            title="删除批注"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteAnnotation(ann.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>

                      {ann.selectedText && (
                        <div className="pdf-ann-quote">{ann.selectedText}</div>
                      )}

                      <textarea
                        ref={(el) => {
                          if (el) commentRefs.current.set(ann.id, el);
                          else commentRefs.current.delete(ann.id);
                        }}
                        className="pdf-ann-comment"
                        placeholder="写下批注…"
                        rows={2}
                        value={ann.comment}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => handleUpdateComment(ann.id, e.target.value)}
                      />
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {selectionPopover && (
        <div
          className="pdf-selection-popover"
          style={{
            left: selectionPopover.clientX,
            top: selectionPopover.clientY,
          }}
        >
          {ALL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className="pdf-color-dot"
              style={{ background: COLOR_MAP[c].solid }}
              title={`${COLOR_MAP[c].label}色高亮`}
              onClick={() => {
                setActiveColor(c);
                createAnnotation({
                  page: selectionPopover.page,
                  kind: 'highlight',
                  color: c,
                  rects: selectionPopover.rects,
                  selectedText: selectionPopover.selectedText,
                  focusComment: false,
                });
                window.getSelection()?.removeAllRanges();
                setSelectionPopover(null);
              }}
            />
          ))}
          <button
            className="mini-action-btn"
            onClick={() => {
              createAnnotation({
                page: selectionPopover.page,
                kind: 'highlight',
                color: activeColor,
                rects: selectionPopover.rects,
                selectedText: selectionPopover.selectedText,
                focusComment: true,
              });
              window.getSelection()?.removeAllRanges();
              setSelectionPopover(null);
            }}
          >
            <MessageSquarePlus size={12} style={{ marginRight: 3, verticalAlign: '-2px' }} />
            高亮并批注
          </button>
          <button
            className="mini-action-btn"
            onClick={() => {
              const snippet = `#quote(attribution: [${title} · 第 ${selectionPopover.page} 页])[${selectionPopover.selectedText}]`;
              void navigator.clipboard.writeText(snippet);
              onNotify('已复制 Typst 引用');
              window.getSelection()?.removeAllRanges();
              setSelectionPopover(null);
            }}
          >
            复制引用
          </button>
        </div>
      )}
    </div>
  );
};
