import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  FileOutput,
  Grid,
  Highlighter,
  Minus,
  Pen,
  Redo2,
  Save,
  Square,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import type {
  SketchDocument,
  SketchElement,
  SketchPoint,
  SketchTool,
} from '../../shared/types';
import { renderSketchToSvg } from '../../shared/rag';

interface SketchEditorProps {
  relPath: string;
  title: string;
  canInsertToNote: boolean;
  onInsertIntoActiveNote: (svgRelPath: string, title: string) => void;
  onVaultUpdated: () => void;
  onNotify: (msg: string) => void;
}

const INK_COLORS = [
  '#f3f4f6',
  '#1f2328',
  '#7c6af7',
  '#3b82f6',
  '#22c55e',
  '#ef4444',
  '#eab308',
];

const STROKE_WIDTHS = [2, 4, 7, 12];

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function hitTestElement(el: SketchElement, x: number, y: number): boolean {
  const tol = Math.max(10, el.strokeWidth + 6);
  if (el.tool === 'text' && el.points.length > 0) {
    const p = el.points[0];
    const w = Math.max(40, (el.text?.length ?? 2) * el.strokeWidth * 3);
    const h = Math.max(24, el.strokeWidth * 5);
    return x >= p.x - 6 && x <= p.x + w && y >= p.y - h && y <= p.y + 8;
  }
  if (el.tool === 'rect' && el.points.length >= 2) {
    const [p0, p1] = [el.points[0], el.points[el.points.length - 1]];
    const minX = Math.min(p0.x, p1.x);
    const maxX = Math.max(p0.x, p1.x);
    const minY = Math.min(p0.y, p1.y);
    const maxY = Math.max(p0.y, p1.y);
    const nearV =
      (Math.abs(x - minX) <= tol || Math.abs(x - maxX) <= tol) &&
      y >= minY - tol &&
      y <= maxY + tol;
    const nearH =
      (Math.abs(y - minY) <= tol || Math.abs(y - maxY) <= tol) &&
      x >= minX - tol &&
      x <= maxX + tol;
    return nearV || nearH;
  }
  if (el.tool === 'ellipse' && el.points.length >= 2) {
    const [p0, p1] = [el.points[0], el.points[el.points.length - 1]];
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const rx = Math.max(4, Math.abs(p1.x - p0.x) / 2);
    const ry = Math.max(4, Math.abs(p1.y - p0.y) / 2);
    const norm = Math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2);
    return Math.abs(norm - 1) <= 0.18;
  }
  if (el.points.length === 1) {
    return Math.hypot(x - el.points[0].x, y - el.points[0].y) <= tol;
  }
  for (let i = 0; i < el.points.length - 1; i++) {
    const a = el.points[i];
    const b = el.points[i + 1];
    if (distPointToSegment(x, y, a.x, a.y, b.x, b.y) <= tol) {
      return true;
    }
  }
  return false;
}

function drawElementOnCanvas(
  ctx: CanvasRenderingContext2D,
  el: SketchElement
): void {
  ctx.save();
  ctx.globalAlpha = el.opacity;
  ctx.strokeStyle = el.color;
  ctx.fillStyle = el.color;
  ctx.lineWidth = el.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (el.tool === 'pen' || el.tool === 'highlighter') {
    const pts = el.points;
    if (pts.length === 0) {
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) {
      ctx.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
  } else if (el.tool === 'line' || el.tool === 'arrow') {
    if (el.points.length >= 2) {
      const p0 = el.points[0];
      const p1 = el.points[el.points.length - 1];
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();

      if (el.tool === 'arrow') {
        const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        const headLen = Math.max(10, el.strokeWidth * 3.2);
        ctx.beginPath();
        ctx.moveTo(
          p1.x - Math.cos(angle - 0.45) * headLen,
          p1.y - Math.sin(angle - 0.45) * headLen
        );
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(
          p1.x - Math.cos(angle + 0.45) * headLen,
          p1.y - Math.sin(angle + 0.45) * headLen
        );
        ctx.stroke();
      }
    }
  } else if (el.tool === 'rect') {
    if (el.points.length >= 2) {
      const p0 = el.points[0];
      const p1 = el.points[el.points.length - 1];
      ctx.beginPath();
      ctx.roundRect(
        Math.min(p0.x, p1.x),
        Math.min(p0.y, p1.y),
        Math.abs(p1.x - p0.x),
        Math.abs(p1.y - p0.y),
        4
      );
      ctx.stroke();
    }
  } else if (el.tool === 'ellipse') {
    if (el.points.length >= 2) {
      const p0 = el.points[0];
      const p1 = el.points[el.points.length - 1];
      ctx.beginPath();
      ctx.ellipse(
        (p0.x + p1.x) / 2,
        (p0.y + p1.y) / 2,
        Math.abs(p1.x - p0.x) / 2,
        Math.abs(p1.y - p0.y) / 2,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }
  } else if (el.tool === 'text' && el.text && el.points.length > 0) {
    const p = el.points[0];
    const fontSize = Math.max(14, el.strokeWidth * 4.5);
    ctx.font = `${fontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    ctx.fillText(el.text, p.x, p.y);
  }

  ctx.restore();
}

export const SketchEditor: React.FC<SketchEditorProps> = ({
  relPath,
  title,
  canInsertToNote,
  onInsertIntoActiveNote,
  onVaultUpdated,
  onNotify,
}) => {
  const [doc, setDoc] = useState<SketchDocument | null>(null);
  const [undoStack, setUndoStack] = useState<SketchElement[][]>([]);
  const [redoStack, setRedoStack] = useState<SketchElement[][]>([]);
  const [dirty, setDirty] = useState(false);

  const [tool, setTool] = useState<SketchTool>('pen');
  const [color, setColor] = useState('#7c6af7');
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [draftElement, setDraftElement] = useState<SketchElement | null>(null);
  const [textInputPos, setTextInputPos] = useState<{
    x: number;
    y: number;
    text: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const isErasingRef = useRef(false);
  const docRef = useRef(doc);
  docRef.current = doc;

  // Load sketch document
  useEffect(() => {
    let cancelled = false;
    setDoc(null);
    setUndoStack([]);
    setRedoStack([]);
    setDirty(false);
    setDraftElement(null);
    setTextInputPos(null);

    void window.snoteAPI.readSketch(relPath).then((loaded) => {
      if (!cancelled) {
        setDoc(loaded);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [relPath]);

  const saveNow = useCallback(
    async (explicitDoc?: SketchDocument) => {
      const targetDoc = explicitDoc ?? docRef.current;
      if (!targetDoc) return null;
      const stamped: SketchDocument = {
        ...targetDoc,
        updatedAt: Date.now(),
      };
      const svg = renderSketchToSvg(stamped);
      const res = await window.snoteAPI.saveSketch(relPath, stamped, svg);
      setDirty(false);
      onVaultUpdated();
      return res;
    },
    [relPath, onVaultUpdated]
  );

  // Debounced auto-save
  useEffect(() => {
    if (!dirty || !doc) return;
    const timer = setTimeout(() => {
      void saveNow(doc);
    }, 750);
    return () => clearTimeout(timer);
  }, [dirty, doc, saveNow]);

  // Render canvas whenever doc or draft changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !doc) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = doc.width * dpr;
    canvas.height = doc.height * dpr;
    canvas.style.width = `${doc.width}px`;
    canvas.style.height = `${doc.height}px`;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, doc.width, doc.height);

    // Background fill
    if (doc.background === 'white') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, doc.width, doc.height);
    } else if (doc.background === 'dark') {
      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, doc.width, doc.height);
    } else if (doc.background === 'grid') {
      ctx.fillStyle = '#1b1c20';
      ctx.fillRect(0, 0, doc.width, doc.height);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= doc.width; x += 24) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, doc.height);
        ctx.stroke();
      }
      for (let y = 0; y <= doc.height; y += 24) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(doc.width, y);
        ctx.stroke();
      }
    } else if (doc.background === 'dots') {
      ctx.fillStyle = '#1b1c20';
      ctx.fillRect(0, 0, doc.width, doc.height);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      for (let x = 16; x < doc.width; x += 24) {
        for (let y = 16; y < doc.height; y += 24) {
          ctx.beginPath();
          ctx.arc(x, y, 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    for (const el of doc.elements) {
      drawElementOnCanvas(ctx, el);
    }
    if (draftElement) {
      drawElementOnCanvas(ctx, draftElement);
    }
    ctx.restore();
  }, [doc, draftElement]);

  const commitElements = useCallback(
    (nextElements: SketchElement[]) => {
      setDoc((prev) => {
        if (!prev) return prev;
        setUndoStack((u) => [...u.slice(-39), prev.elements]);
        setRedoStack([]);
        return { ...prev, elements: nextElements, updatedAt: Date.now() };
      });
      setDirty(true);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setDoc((prev) => {
      if (!prev || undoStack.length === 0) return prev;
      const previous = undoStack[undoStack.length - 1];
      setUndoStack((u) => u.slice(0, -1));
      setRedoStack((r) => [...r, prev.elements]);
      setDirty(true);
      return { ...prev, elements: previous, updatedAt: Date.now() };
    });
  }, [undoStack]);

  const handleRedo = useCallback(() => {
    setDoc((prev) => {
      if (!prev || redoStack.length === 0) return prev;
      const next = redoStack[redoStack.length - 1];
      setRedoStack((r) => r.slice(0, -1));
      setUndoStack((u) => [...u, prev.elements]);
      setDirty(true);
      return { ...prev, elements: next, updatedAt: Date.now() };
    });
  }, [redoStack]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): SketchPoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = (doc?.width ?? 1200) / rect.width;
    const scaleY = (doc?.height ?? 800) / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
      pressure: e.pressure,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!doc || e.button !== 0) return;
    const pt = toCanvasPoint(e);

    if (tool === 'text') {
      setTextInputPos({ x: pt.x, y: pt.y, text: '' });
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === 'eraser') {
      isErasingRef.current = true;
      const remaining = doc.elements.filter((el) => !hitTestElement(el, pt.x, pt.y));
      if (remaining.length !== doc.elements.length) {
        commitElements(remaining);
      }
      return;
    }

    isDrawingRef.current = true;
    const newEl: SketchElement = {
      id: `sk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color,
      strokeWidth: tool === 'highlighter' ? strokeWidth * 3.5 : strokeWidth,
      opacity: tool === 'highlighter' ? 0.35 : 1,
      points: [pt],
    };
    setDraftElement(newEl);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!doc) return;
    const pt = toCanvasPoint(e);

    if (isErasingRef.current) {
      const remaining = doc.elements.filter((el) => !hitTestElement(el, pt.x, pt.y));
      if (remaining.length !== doc.elements.length) {
        commitElements(remaining);
      }
      return;
    }

    if (!isDrawingRef.current || !draftElement) return;
    setDraftElement((prev) => {
      if (!prev) return prev;
      if (prev.tool === 'pen' || prev.tool === 'highlighter') {
        const last = prev.points[prev.points.length - 1];
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 2) {
          return prev;
        }
        return { ...prev, points: [...prev.points, pt] };
      }
      return { ...prev, points: [prev.points[0], pt] };
    });
  };

  const handlePointerUp = () => {
    isErasingRef.current = false;
    if (!isDrawingRef.current || !draftElement || !doc) {
      isDrawingRef.current = false;
      setDraftElement(null);
      return;
    }
    isDrawingRef.current = false;
    commitElements([...doc.elements, draftElement]);
    setDraftElement(null);
  };

  const commitTextBox = () => {
    if (!textInputPos || !doc) return;
    const txt = textInputPos.text.trim();
    if (txt) {
      const textEl: SketchElement = {
        id: `sk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: 'text',
        color,
        strokeWidth,
        opacity: 1,
        points: [{ x: textInputPos.x, y: textInputPos.y }],
        text: txt,
      };
      commitElements([...doc.elements, textEl]);
    }
    setTextInputPos(null);
  };

  if (!doc) {
    return <div className="empty-state">正在加载手绘草稿…</div>;
  }

  return (
    <div className="sketch-root">
      <div className="sketch-toolbar">
        <div className="pdf-toolbar-group">
          <div className="segmented" title="绘图工具">
            <button
              className={`segmented-btn ${tool === 'pen' ? 'active' : ''}`}
              onClick={() => setTool('pen')}
              title="画笔"
            >
              <Pen size={12} />
              画笔
            </button>
            <button
              className={`segmented-btn ${tool === 'highlighter' ? 'active' : ''}`}
              onClick={() => setTool('highlighter')}
              title="荧光笔"
            >
              <Highlighter size={12} />
              荧光
            </button>
            <button
              className={`segmented-btn ${tool === 'line' ? 'active' : ''}`}
              onClick={() => setTool('line')}
              title="直线"
            >
              <Minus size={12} />
              直线
            </button>
            <button
              className={`segmented-btn ${tool === 'arrow' ? 'active' : ''}`}
              onClick={() => setTool('arrow')}
              title="箭头"
            >
              <ArrowUpRight size={12} />
              箭头
            </button>
            <button
              className={`segmented-btn ${tool === 'rect' ? 'active' : ''}`}
              onClick={() => setTool('rect')}
              title="矩形"
            >
              <Square size={12} />
              矩形
            </button>
            <button
              className={`segmented-btn ${tool === 'ellipse' ? 'active' : ''}`}
              onClick={() => setTool('ellipse')}
              title="椭圆"
            >
              <Circle size={12} />
              椭圆
            </button>
            <button
              className={`segmented-btn ${tool === 'text' ? 'active' : ''}`}
              onClick={() => setTool('text')}
              title="文字标注"
            >
              <Type size={12} />
              文字
            </button>
            <button
              className={`segmented-btn ${tool === 'eraser' ? 'active' : ''}`}
              onClick={() => setTool('eraser')}
              title="橡皮擦"
            >
              <Eraser size={12} />
              橡皮
            </button>
          </div>
        </div>

        <div className="pdf-toolbar-group">
          <div className="pdf-color-picker">
            {INK_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`pdf-color-dot ${color === c ? 'active' : ''}`}
                style={{ background: c, border: c === '#1f2328' ? '1px solid #555' : undefined }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>

          <div className="segmented" title="线条粗细">
            {STROKE_WIDTHS.map((w) => (
              <button
                key={w}
                className={`segmented-btn ${strokeWidth === w ? 'active' : ''}`}
                onClick={() => setStrokeWidth(w)}
              >
                {w}px
              </button>
            ))}
          </div>
        </div>

        <div className="pdf-toolbar-group">
          <div className="segmented" title="画布背景">
            {(
              [
                ['grid', '网格'],
                ['dots', '点阵'],
                ['white', '纯白'],
                ['dark', '深色'],
              ] as const
            ).map(([bgKey, label]) => (
              <button
                key={bgKey}
                className={`segmented-btn ${doc.background === bgKey ? 'active' : ''}`}
                onClick={() => {
                  setDoc((prev) => (prev ? { ...prev, background: bgKey } : prev));
                  setDirty(true);
                }}
              >
                {bgKey === 'grid' && <Grid size={11} />}
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="pdf-toolbar-group">
          <button
            className="icon-btn icon-btn-sm"
            disabled={undoStack.length === 0}
            title="撤销"
            onClick={handleUndo}
          >
            <Undo2 size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            disabled={redoStack.length === 0}
            title="重做"
            onClick={handleRedo}
          >
            <Redo2 size={14} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            title="清空画布"
            onClick={() => {
              if (doc.elements.length > 0) commitElements([]);
            }}
          >
            <Trash2 size={14} />
          </button>
          <button
            className="pill-btn"
            style={{ height: 24, fontSize: 11 }}
            onClick={() => {
              void saveNow().then(() => onNotify(`已保存草稿 ${title}`));
            }}
          >
            <Save size={12} />
            {dirty ? '保存*' : '已保存'}
          </button>
          {canInsertToNote && (
            <button
              className="pill-btn"
              style={{
                height: 24,
                fontSize: 11,
                borderColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
              onClick={() => {
                void saveNow().then((res) => {
                  if (res) onInsertIntoActiveNote(res.svgRelPath, title);
                });
              }}
              title="保存并作为矢量图插入到当前 Typst 笔记"
            >
              <FileOutput size={12} />
              插入到笔记
            </button>
          )}
        </div>
      </div>

      <div className="sketch-canvas-wrap">
        <div
          style={{
            position: 'relative',
            width: doc.width,
            height: doc.height,
            boxShadow: 'var(--shadow-paper)',
            borderRadius: 6,
            overflow: 'hidden',
            border: '1px solid var(--border-color)',
          }}
        >
          <canvas
            ref={canvasRef}
            className="sketch-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          />

          {textInputPos && (
            <input
              className="sketch-text-input"
              style={{
                left: textInputPos.x,
                top: textInputPos.y - 18,
                color,
              }}
              autoFocus
              placeholder="输入标注文字后回车…"
              value={textInputPos.text}
              onChange={(e) =>
                setTextInputPos((prev) =>
                  prev ? { ...prev, text: e.target.value } : prev
                )
              }
              onBlur={commitTextBox}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTextBox();
                if (e.key === 'Escape') setTextInputPos(null);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
