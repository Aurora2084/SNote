import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Eye, EyeOff, Search } from 'lucide-react';
import type { GraphEdge, GraphNode } from '../../shared/types';

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface GraphViewProps {
  mode: 'full' | 'local';
  nodes: GraphNode[];
  edges: GraphEdge[];
  activeRelPath: string | null;
  theme: 'dark' | 'light';
  onSelectNode: (node: GraphNode) => void;
}

export const GraphView: React.FC<GraphViewProps> = ({
  mode,
  nodes,
  edges,
  activeRelPath,
  theme,
  onSelectNode,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [filterText, setFilterText] = useState('');
  const [showUnresolved, setShowUnresolved] = useState(true);

  const filteredData = useMemo(() => {
    let baseNodes = nodes;
    let baseEdges = edges;

    if (mode === 'local') {
      if (!activeRelPath) {
        return { nodes: [] as GraphNode[], edges: [] as GraphEdge[] };
      }
      const neighborIds = new Set<string>([activeRelPath]);
      for (const e of edges) {
        if (e.source === activeRelPath) neighborIds.add(e.target);
        if (e.target === activeRelPath) neighborIds.add(e.source);
      }
      baseNodes = nodes.filter((n) => neighborIds.has(n.id));
      baseEdges = edges.filter(
        (e) => neighborIds.has(e.source) && neighborIds.has(e.target)
      );
    }

    if (!showUnresolved) {
      const allowed = new Set(
        baseNodes.filter((n) => n.resolved).map((n) => n.id)
      );
      baseNodes = baseNodes.filter((n) => allowed.has(n.id));
      baseEdges = baseEdges.filter(
        (e) => allowed.has(e.source) && allowed.has(e.target)
      );
    }

    const q = filterText.trim().toLowerCase();
    if (q) {
      const matchedIds = new Set(
        baseNodes
          .filter((n) => n.label.toLowerCase().includes(q))
          .map((n) => n.id)
      );
      baseNodes = baseNodes.filter((n) => matchedIds.has(n.id));
      baseEdges = baseEdges.filter(
        (e) => matchedIds.has(e.source) && matchedIds.has(e.target)
      );
    }

    return { nodes: baseNodes, edges: baseEdges };
  }, [mode, nodes, edges, activeRelPath, showUnresolved, filterText]);

  const simRef = useRef<{
    simNodes: SimNode[];
    nodeById: Map<string, SimNode>;
    edges: GraphEdge[];
    panX: number;
    panY: number;
    scale: number;
    hoveredId: string | null;
    dragNodeId: string | null;
    panning: boolean;
    lastMouseX: number;
    lastMouseY: number;
    dragMoved: boolean;
  }>({
    simNodes: [],
    nodeById: new Map(),
    edges: [],
    panX: 0,
    panY: 0,
    scale: 1,
    hoveredId: null,
    dragNodeId: null,
    panning: false,
    lastMouseX: 0,
    lastMouseY: 0,
    dragMoved: false,
  });

  // Reset simulation positions smoothly when node set changes
  useEffect(() => {
    const prevMap = simRef.current.nodeById;
    const count = Math.max(1, filteredData.nodes.length);
    const radius = mode === 'local' ? 95 : Math.min(220, 60 + count * 14);

    const nextSimNodes: SimNode[] = filteredData.nodes.map((n, idx) => {
      const existing = prevMap.get(n.id);
      if (existing) {
        return { ...n, x: existing.x, y: existing.y, vx: existing.vx, vy: existing.vy };
      }
      const angle = (idx / count) * Math.PI * 2;
      const r = n.id === activeRelPath && mode === 'local' ? 0 : radius;
      return {
        ...n,
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
        vx: 0,
        vy: 0,
      };
    });

    const nextMap = new Map<string, SimNode>();
    for (const sn of nextSimNodes) nextMap.set(sn.id, sn);

    simRef.current.simNodes = nextSimNodes;
    simRef.current.nodeById = nextMap;
    simRef.current.edges = filteredData.edges;
  }, [filteredData, mode, activeRelPath]);

  const latestPropsRef = useRef({ activeRelPath, theme, onSelectNode });
  latestPropsRef.current = { activeRelPath, theme, onSelectNode };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = window.devicePixelRatio || 1;
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const stepSimulation = () => {
      const s = simRef.current;
      const list = s.simNodes;
      const nCount = list.length;

      // Repulsion
      const repulsion = mode === 'local' ? 2400 : 3200;
      for (let i = 0; i < nCount; i++) {
        const a = list[i];
        for (let j = i + 1; j < nCount; j++) {
          const b = list[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1) {
            dx = (Math.random() - 0.5) * 2;
            dy = (Math.random() - 0.5) * 2;
            distSq = 4;
          }
          const force = repulsion / distSq;
          const dist = Math.sqrt(distSq);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          if (s.dragNodeId !== a.id) {
            a.vx += fx;
            a.vy += fy;
          }
          if (s.dragNodeId !== b.id) {
            b.vx -= fx;
            b.vy -= fy;
          }
        }
      }

      // Spring attraction along edges
      const targetLen = mode === 'local' ? 110 : 125;
      const springK = 0.032;
      for (const e of s.edges) {
        const src = s.nodeById.get(e.source);
        const dst = s.nodeById.get(e.target);
        if (!src || !dst) continue;
        const dx = dst.x - src.x;
        const dy = dst.y - src.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const force = (dist - targetLen) * springK;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (s.dragNodeId !== src.id) {
          src.vx += fx;
          src.vy += fy;
        }
        if (s.dragNodeId !== dst.id) {
          dst.vx -= fx;
          dst.vy -= fy;
        }
      }

      // Center gravity + velocity damping
      const gravity = 0.015;
      const damping = 0.84;
      for (const n of list) {
        if (s.dragNodeId === n.id) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx = (n.vx - n.x * gravity) * damping;
        n.vy = (n.vy - n.y * gravity) * damping;
        n.x += n.vx;
        n.y += n.vy;
      }
    };

    const draw = () => {
      stepSimulation();

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const s = simRef.current;
      const isDark = latestPropsRef.current.theme === 'dark';
      const activeId = latestPropsRef.current.activeRelPath;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      // Subtle Swiss micro-dot grid background
      ctx.fillStyle = isDark ? '#263144' : '#cbd5e1';
      for (let gx = 8; gx < w; gx += 18) {
        for (let gy = 8; gy < h; gy += 18) {
          ctx.fillRect(gx, gy, 1, 1);
        }
      }

      ctx.translate(w / 2 + s.panX, h / 2 + s.panY);
      ctx.scale(s.scale, s.scale);

      const hoveredId = s.hoveredId;
      const connectedToHovered = new Set<string>();
      if (hoveredId) {
        connectedToHovered.add(hoveredId);
        for (const e of s.edges) {
          if (e.source === hoveredId) connectedToHovered.add(e.target);
          if (e.target === hoveredId) connectedToHovered.add(e.source);
        }
      }

      // Draw edges
      for (const e of s.edges) {
        const src = s.nodeById.get(e.source);
        const dst = s.nodeById.get(e.target);
        if (!src || !dst) continue;

        const highlighted =
          hoveredId !== null &&
          (e.source === hoveredId || e.target === hoveredId);
        const dimmed = hoveredId !== null && !highlighted;

        ctx.beginPath();
        ctx.moveTo(src.x, src.y);
        ctx.lineTo(dst.x, dst.y);
        ctx.lineWidth = highlighted ? 1.8 / s.scale : 1 / s.scale;
        ctx.strokeStyle = highlighted
          ? isDark
            ? '#60a5fa'
            : '#2563eb'
          : dimmed
            ? isDark
              ? 'rgba(148, 163, 184, 0.14)'
              : 'rgba(100, 116, 139, 0.14)'
            : isDark
              ? 'rgba(148, 163, 184, 0.34)'
              : 'rgba(100, 116, 139, 0.32)';
        ctx.stroke();

        // Subtle directional arrowhead
        const angle = Math.atan2(dst.y - src.y, dst.x - src.x);
        const dstRadius = 5 + Math.min(8, dst.degree * 1.4);
        const ax = dst.x - Math.cos(angle) * (dstRadius + 3);
        const ay = dst.y - Math.sin(angle) * (dstRadius + 3);
        const arrowSize = 4.5 / Math.max(0.7, Math.sqrt(s.scale));
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(
          ax - Math.cos(angle - 0.45) * arrowSize,
          ay - Math.sin(angle - 0.45) * arrowSize
        );
        ctx.lineTo(
          ax - Math.cos(angle + 0.45) * arrowSize,
          ay - Math.sin(angle + 0.45) * arrowSize
        );
        ctx.closePath();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fill();
      }

      // Draw nodes
      for (const n of s.simNodes) {
        const r = 5.5 + Math.min(8, n.degree * 1.4);
        const isCurrent = activeId !== null && n.id === activeId;
        const isHovered = hoveredId === n.id;
        const isNeighbor = hoveredId !== null && connectedToHovered.has(n.id);
        const dimmed = hoveredId !== null && !isNeighbor;

        ctx.save();
        if (dimmed) ctx.globalAlpha = 0.24;

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);

        if (!n.resolved) {
          ctx.fillStyle = isDark ? '#1e2738' : '#f1f5f9';
          ctx.fill();
          ctx.setLineDash([3, 2]);
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = isDark ? '#94a3b8' : '#64748b';
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (isCurrent || isHovered) {
          ctx.fillStyle = isDark ? '#3b82f6' : '#2563eb';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = isDark ? '#f8fafc' : '#ffffff';
          ctx.stroke();
        } else {
          ctx.fillStyle = isDark ? '#64748b' : '#94a3b8';
          ctx.fill();
        }

        // Labels
        if (s.scale > 0.55 || isHovered || isCurrent || mode === 'local') {
          ctx.font = `${isCurrent || isHovered ? '600 ' : ''}${Math.round(
            11.5 / Math.max(0.85, Math.min(1.2, s.scale))
          )}px "Segoe UI", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = isCurrent || isHovered
            ? isDark
              ? '#f5f5f7'
              : '#111113'
            : isDark
              ? '#b4b4c0'
              : '#4a4c57';
          ctx.fillText(n.label, n.x, n.y + r + 4);
        }

        ctx.restore();
      }

      ctx.restore();
      animId = requestAnimationFrame(draw);
    };

    animId = requestAnimationFrame(draw);

    const screenToWorld = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const s = simRef.current;
      return {
        wx: (sx - rect.width / 2 - s.panX) / s.scale,
        wy: (sy - rect.height / 2 - s.panY) / s.scale,
      };
    };

    const findNodeAt = (wx: number, wy: number): SimNode | null => {
      const s = simRef.current;
      for (let i = s.simNodes.length - 1; i >= 0; i--) {
        const n = s.simNodes[i];
        const r = 8 + Math.min(8, n.degree * 1.4);
        const dx = wx - n.x;
        const dy = wy - n.y;
        if (dx * dx + dy * dy <= r * r) {
          return n;
        }
      }
      return null;
    };

    const onMouseDown = (e: MouseEvent) => {
      const s = simRef.current;
      const { wx, wy } = screenToWorld(e.clientX, e.clientY);
      const hit = findNodeAt(wx, wy);
      s.lastMouseX = e.clientX;
      s.lastMouseY = e.clientY;
      s.dragMoved = false;

      if (hit) {
        s.dragNodeId = hit.id;
      } else {
        s.panning = true;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const s = simRef.current;
      const dx = e.clientX - s.lastMouseX;
      const dy = e.clientY - s.lastMouseY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        s.dragMoved = true;
      }
      s.lastMouseX = e.clientX;
      s.lastMouseY = e.clientY;

      if (s.dragNodeId) {
        const node = s.nodeById.get(s.dragNodeId);
        if (node) {
          node.x += dx / s.scale;
          node.y += dy / s.scale;
        }
        return;
      }

      if (s.panning) {
        s.panX += dx;
        s.panY += dy;
        return;
      }

      const { wx, wy } = screenToWorld(e.clientX, e.clientY);
      const hit = findNodeAt(wx, wy);
      s.hoveredId = hit ? hit.id : null;
      canvas.style.cursor = hit ? 'pointer' : 'grab';
    };

    const onMouseUp = (e: MouseEvent) => {
      const s = simRef.current;
      if (s.dragNodeId && !s.dragMoved) {
        const node = s.nodeById.get(s.dragNodeId);
        if (node) {
          latestPropsRef.current.onSelectNode(node);
        }
      }
      s.dragNodeId = null;
      s.panning = false;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = simRef.current;
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      s.scale = Math.min(3.5, Math.max(0.25, s.scale * factor));
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [mode]);

  const recenter = () => {
    simRef.current.panX = 0;
    simRef.current.panY = 0;
    simRef.current.scale = 1;
  };

  return (
    <div className="graph-container">
      {mode === 'full' && (
        <div className="graph-overlay-controls">
          <div style={{ position: 'relative' }}>
            <input
              className="search-input"
              style={{ width: 170, height: 26, paddingLeft: 26, fontSize: 12 }}
              placeholder="筛选节点…"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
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

          <button
            className="pill-btn"
            onClick={() => setShowUnresolved((v) => !v)}
            title="显示或隐藏尚未创建的虚线链接节点"
          >
            {showUnresolved ? <Eye size={13} /> : <EyeOff size={13} />}
            未创建节点
          </button>

          <button
            className="icon-btn icon-btn-sm"
            onClick={recenter}
            title="居中视图"
          >
            <Crosshair size={14} />
          </button>
        </div>
      )}

      <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />

      <div className="graph-legend">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: 'var(--accent-text)',
            }}
          />
          当前笔记
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: '#8a8aa0',
            }}
          />
          已有笔记
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              border: '1.5px dashed var(--accent-unresolved)',
            }}
          />
          未创建（点击新建）
        </span>
      </div>
    </div>
  );
};
