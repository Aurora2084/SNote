import fs from 'node:fs/promises';
import path from 'node:path';
import type { SketchDocument } from '../shared/types';
import { renderSketchToSvg } from '../shared/rag';
import { normalizeRelPath } from '../shared/wikilink';

export function getSvgSiblingRelPath(sketchRelPath: string): string {
  const norm = normalizeRelPath(sketchRelPath);
  if (/\.sketch\.json$/i.test(norm)) {
    return norm.replace(/\.sketch\.json$/i, '.svg');
  }
  return `${norm}.svg`;
}

export class SketchService {
  private resolveSafePath(vaultPath: string, relPath: string): string {
    const root = path.resolve(vaultPath);
    const norm = normalizeRelPath(relPath);
    const target = path.resolve(root, norm);
    const rel = path.relative(root, target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Unsafe sketch path outside vault: ${relPath}`);
    }
    return target;
  }

  async createSketch(
    vaultPath: string,
    requestedRelPath?: string
  ): Promise<{ relPath: string; svgRelPath: string }> {
    let relPath: string;
    if (requestedRelPath && requestedRelPath.trim()) {
      relPath = normalizeRelPath(requestedRelPath);
      if (!/\.sketch\.json$/i.test(relPath)) {
        relPath = `${relPath.replace(/\.json$/i, '')}.sketch.json`;
      }
    } else {
      const now = new Date();
      const stamp = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0'),
        '-',
        String(now.getHours()).padStart(2, '0'),
        String(now.getMinutes()).padStart(2, '0'),
        String(now.getSeconds()).padStart(2, '0'),
      ].join('');
      relPath = `Sketches/草稿-${stamp}.sketch.json`;
    }

    const svgRelPath = getSvgSiblingRelPath(relPath);
    const absJson = this.resolveSafePath(vaultPath, relPath);
    const absSvg = this.resolveSafePath(vaultPath, svgRelPath);

    try {
      await fs.access(absJson);
      return { relPath, svgRelPath };
    } catch {
      // create new sketch
    }

    const emptyDoc: SketchDocument = {
      version: 1,
      width: 1200,
      height: 800,
      background: 'grid',
      elements: [],
      updatedAt: Date.now(),
    };
    const svg = renderSketchToSvg(emptyDoc);

    await fs.mkdir(path.dirname(absJson), { recursive: true });
    await Promise.all([
      fs.writeFile(absJson, JSON.stringify(emptyDoc, null, 2), 'utf-8'),
      fs.writeFile(absSvg, svg, 'utf-8'),
    ]);

    return { relPath, svgRelPath };
  }

  async readSketch(vaultPath: string, relPath: string): Promise<SketchDocument> {
    const absJson = this.resolveSafePath(vaultPath, relPath);
    const raw = await fs.readFile(absJson, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SketchDocument>;
    return {
      version: 1,
      width: parsed.width ?? 1200,
      height: parsed.height ?? 800,
      background: parsed.background ?? 'grid',
      elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      updatedAt: parsed.updatedAt ?? Date.now(),
    };
  }

  async saveSketch(
    vaultPath: string,
    relPath: string,
    doc: SketchDocument,
    svgContent: string
  ): Promise<{ relPath: string; svgRelPath: string }> {
    const norm = normalizeRelPath(relPath);
    const svgRelPath = getSvgSiblingRelPath(norm);
    const absJson = this.resolveSafePath(vaultPath, norm);
    const absSvg = this.resolveSafePath(vaultPath, svgRelPath);

    await fs.mkdir(path.dirname(absJson), { recursive: true });

    const tmpJson = `${absJson}.${process.pid}.tmp`;
    const tmpSvg = `${absSvg}.${process.pid}.tmp`;
    await Promise.all([
      fs.writeFile(tmpJson, JSON.stringify(doc, null, 2), 'utf-8'),
      fs.writeFile(tmpSvg, svgContent, 'utf-8'),
    ]);
    await Promise.all([
      fs.rename(tmpJson, absJson),
      fs.rename(tmpSvg, absSvg),
    ]);

    return { relPath: norm, svgRelPath };
  }
}
