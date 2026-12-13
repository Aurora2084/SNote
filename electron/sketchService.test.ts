import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderSketchToSvg } from '../shared/rag';
import { SketchService } from './sketchService';
import { VaultService } from './vaultService';

describe('SketchService', () => {
  let tempVault = '';
  const sketchService = new SketchService();
  const vaultService = new VaultService();

  beforeAll(async () => {
    tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-sketch-test-'));
  });

  afterAll(async () => {
    vaultService.dispose();
    if (tempVault) {
      await fs.rm(tempVault, { recursive: true, force: true });
    }
  });

  it('creates, reads, saves .sketch.json and sibling .svg, and exposes sketch in VaultService tree', async () => {
    const created = await sketchService.createSketch(tempVault, 'Sketches/草稿1');
    expect(created.relPath).toBe('Sketches/草稿1.sketch.json');
    expect(created.svgRelPath).toBe('Sketches/草稿1.svg');

    const doc = await sketchService.readSketch(tempVault, created.relPath);
    doc.elements.push({
      id: 'el-1',
      tool: 'rect',
      color: '#7c6af7',
      strokeWidth: 4,
      opacity: 1,
      points: [
        { x: 20, y: 20 },
        { x: 180, y: 120 },
      ],
    });
    const svg = renderSketchToSvg(doc);
    await sketchService.saveSketch(tempVault, created.relPath, doc, svg);

    const savedSvg = await fs.readFile(
      path.join(tempVault, created.svgRelPath),
      'utf-8'
    );
    expect(savedSvg).toContain('<rect ');

    const idx = await vaultService.openVault(tempVault);
    const sketchesFolder = idx.tree.find((n) => n.name === 'Sketches');
    expect(sketchesFolder?.children?.length).toBe(1);
    expect(sketchesFolder?.children?.[0].fileKind).toBe('sketch');
  });
});
