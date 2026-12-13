import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { PdfAnnotation } from '../shared/types';

export class AnnotationService {
  private baseDirOverride: string | null = null;

  setBaseDirOverride(dir: string | null): void {
    this.baseDirOverride = dir || null;
  }

  private getStorePath(vaultPath: string, pdfKey: string): string {
    const hash = createHash('sha256').update(pdfKey).digest('hex').slice(0, 24);
    if (this.baseDirOverride) {
      return path.join(this.baseDirOverride, `${hash}.json`);
    }
    return path.join(vaultPath, '.snote-annotations', `${hash}.json`);
  }

  async getAnnotations(
    vaultPath: string,
    pdfKey: string
  ): Promise<PdfAnnotation[]> {
    if (!vaultPath) return [];
    const filePath = this.getStorePath(vaultPath, pdfKey);
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as { annotations?: PdfAnnotation[] };
      return Array.isArray(parsed.annotations) ? parsed.annotations : [];
    } catch {
      return [];
    }
  }

  async saveAnnotations(
    vaultPath: string,
    pdfKey: string,
    annotations: PdfAnnotation[]
  ): Promise<void> {
    if (!vaultPath) {
      throw new Error('No vault is open for annotation storage');
    }
    const filePath = this.getStorePath(vaultPath, pdfKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    await fs.writeFile(
      tmpPath,
      JSON.stringify({ pdfKey, annotations }, null, 2),
      'utf-8'
    );
    await fs.rename(tmpPath, filePath);
  }
}
