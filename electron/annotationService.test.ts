import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PdfAnnotation } from '../shared/types';
import { AnnotationService } from './annotationService';

describe('AnnotationService', () => {
  let tempVault = '';
  const service = new AnnotationService();

  beforeAll(async () => {
    tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-ann-test-'));
  });

  afterAll(async () => {
    if (tempVault) {
      await fs.rm(tempVault, { recursive: true, force: true });
    }
  });

  it('saves, reads, updates, and isolates annotations per pdfKey', async () => {
    const keyA = 'vault:paper-a.pdf';
    const keyB = 'abs:C:\\docs\\paper-b.pdf';

    expect(await service.getAnnotations(tempVault, keyA)).toEqual([]);

    const sample: PdfAnnotation[] = [
      {
        id: 'ann-1',
        page: 1,
        kind: 'highlight',
        color: 'yellow',
        rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.03 }],
        selectedText: '量子力学中的哈密顿算符',
        comment: '重点概念',
        createdAt: 1000,
        updatedAt: 1000,
      },
      {
        id: 'ann-2',
        page: 2,
        kind: 'note',
        color: 'purple',
        rects: [{ x: 0.5, y: 0.6, width: 0, height: 0 }],
        selectedText: '',
        comment: '待补充推导',
        createdAt: 2000,
        updatedAt: 2000,
      },
    ];

    await service.saveAnnotations(tempVault, keyA, sample);
    const loadedA = await service.getAnnotations(tempVault, keyA);
    expect(loadedA).toEqual(sample);
    expect(await service.getAnnotations(tempVault, keyB)).toEqual([]);

    const updated = [sample[0]];
    await service.saveAnnotations(tempVault, keyA, updated);
    expect(await service.getAnnotations(tempVault, keyA)).toEqual(updated);
  });
});
