import { execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CompilePreviewResult,
  ExportPdfResult,
  TypstCheckResult,
  TypstDiagnostic,
} from '../shared/types';
import { preprocessTypstForPreview } from '../shared/wikilink';
import { resolveRemoteImagesForTypst } from './imageService';

const execFileAsync = promisify(execFile);

let tempSeq = 0;

export function buildPreviewPreamble(
  previewMode: 'note' | 'paper',
  theme: 'dark' | 'light'
): { preamble: string; lineCount: number } {
  let preamble = '';
  if (previewMode === 'note') {
    if (theme === 'dark') {
      preamble = [
        '#set page(width: 560pt, height: auto, margin: (x: 28pt, y: 24pt), fill: rgb("#151b26"))',
        '#set text(font: ("Segoe UI", "Microsoft YaHei", "SimSun", "Libertinus Serif"), size: 11pt, fill: rgb("#e2e8f0"), lang: "zh", region: "cn")',
        '#show raw: set text(font: ("Consolas", "DejaVu Sans Mono", "Microsoft YaHei", "SimSun"))',
        '#set par(leading: 0.72em)',
        '#show heading: set text(fill: rgb("#f8fafc"), weight: "semibold")',
        '#show raw.where(block: false): box.with(fill: rgb("#1e2738"), inset: (x: 4pt, y: 2pt), outset: (y: 1pt), radius: 3pt)',
        '#show raw.where(block: true): block.with(fill: rgb("#0f131a"), stroke: 0.6pt + rgb("#232c3d"), inset: 10pt, radius: 5pt, width: 100%)',
        '#set table(stroke: 0.5pt + rgb("#232c3d"))',
        '#set line(stroke: 0.6pt + rgb("#232c3d"))',
        '',
      ].join('\n');
    } else {
      preamble = [
        '#set page(width: 560pt, height: auto, margin: (x: 28pt, y: 24pt), fill: rgb("#ffffff"))',
        '#set text(font: ("Segoe UI", "Microsoft YaHei", "SimSun", "Libertinus Serif"), size: 11pt, fill: rgb("#0f172a"), lang: "zh", region: "cn")',
        '#show raw: set text(font: ("Consolas", "DejaVu Sans Mono", "Microsoft YaHei", "SimSun"))',
        '#set par(leading: 0.72em)',
        '#show heading: set text(fill: rgb("#0f172a"), weight: "semibold")',
        '#show raw.where(block: false): box.with(fill: rgb("#eef0f4"), inset: (x: 4pt, y: 2pt), outset: (y: 1pt), radius: 3pt)',
        '#show raw.where(block: true): block.with(fill: rgb("#f6f7f9"), stroke: 0.6pt + rgb("#dfe3eb"), inset: 10pt, radius: 5pt, width: 100%)',
        '#set table(stroke: 0.5pt + rgb("#dfe3eb"))',
        '#set line(stroke: 0.6pt + rgb("#dfe3eb"))',
        '',
      ].join('\n');
    }
  } else {
    preamble = [
      '#set text(font: ("Libertinus Serif", "Microsoft YaHei", "SimSun", "SimHei"), lang: "zh", region: "cn")',
      '#show raw: set text(font: ("Consolas", "DejaVu Sans Mono", "Microsoft YaHei", "SimSun"))',
      '',
    ].join('\n');
  }

  const lineCount = preamble ? preamble.split('\n').length - 1 : 0;
  return { preamble, lineCount };
}

export function scopeSvgIds(svg: string, pageIndex: number): string {
  const prefix = `p${pageIndex}_`;
  return svg
    .replace(/\bid="([^"]+)"/g, `id="${prefix}$1"`)
    .replace(/(xlink:href|href)="#([^"]+)"/g, `$1="#${prefix}$2"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${prefix}$1)`);
}

export function parseTypstDiagnostics(
  stderr: string,
  tempInputPath: string,
  relPath: string,
  preambleLineCount: number
): TypstDiagnostic[] {
  const diagnostics: TypstDiagnostic[] = [];
  const normTemp = path.resolve(tempInputPath).toLowerCase();
  const tempBase = path.basename(tempInputPath).toLowerCase();
  const lines = stderr.split(/\r?\n/);

  for (const rawLine of lines) {
    const lineText = rawLine.trim();
    if (!lineText) continue;

    const match = /^(.+?):(\d+):(\d+):\s*(error|warning):\s*(.+)$/.exec(lineText);
    if (match) {
      const [, filePart, lineStr, colStr, severity, message] = match;
      const resolvedFile = path.resolve(filePart).toLowerCase();
      const isTempFile =
        resolvedFile === normTemp ||
        filePart.toLowerCase().endsWith(tempBase);

      const rawLineNum = Number.parseInt(lineStr, 10);
      const adjustedLine = isTempFile
        ? Math.max(1, rawLineNum - preambleLineCount)
        : Math.max(1, rawLineNum);

      diagnostics.push({
        severity: severity === 'warning' ? 'warning' : 'error',
        file: isTempFile ? relPath : filePart,
        line: adjustedLine,
        col: Math.max(1, Number.parseInt(colStr, 10)),
        message: message.trim(),
      });
    } else if (/^error:\s*/i.test(lineText)) {
      diagnostics.push({
        severity: 'error',
        file: relPath,
        line: 1,
        col: 1,
        message: lineText.replace(/^error:\s*/i, '').trim(),
      });
    }
  }

  return diagnostics;
}

export class TypstService {
  private activeChild: ChildProcess | null = null;
  private latestRequestId = 0;
  private tempBaseDir: string | null = null;
  private packageCacheDir: string | null = null;

  configure(options: {
    tempBaseDir?: string | null;
    packageCacheDir?: string | null;
  }): void {
    if (options.tempBaseDir !== undefined) {
      this.tempBaseDir = options.tempBaseDir || null;
    }
    if (options.packageCacheDir !== undefined) {
      this.packageCacheDir = options.packageCacheDir || null;
    }
  }

  private buildExecEnv(): NodeJS.ProcessEnv | undefined {
    if (!this.tempBaseDir && !this.packageCacheDir) {
      return undefined;
    }
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (this.tempBaseDir) {
      env.TEMP = this.tempBaseDir;
      env.TMP = this.tempBaseDir;
    }
    if (this.packageCacheDir) {
      env.TYPST_PACKAGE_CACHE_PATH = this.packageCacheDir;
    }
    return env;
  }

  async checkTypst(typstPath = 'typst'): Promise<TypstCheckResult> {
    try {
      const { stdout } = await execFileAsync(typstPath, ['--version'], {
        timeout: 5000,
        env: this.buildExecEnv(),
      });
      return {
        available: true,
        version: stdout.trim(),
      };
    } catch (err) {
      return {
        available: false,
        version: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async compilePreview(params: {
    content: string;
    relPath: string;
    vaultPath: string;
    allRelPaths: string[];
    previewMode: 'note' | 'paper';
    theme: 'dark' | 'light';
    typstPath?: string;
    requestId: number;
  }): Promise<CompilePreviewResult> {
    const started = Date.now();
    this.latestRequestId = Math.max(this.latestRequestId, params.requestId);

    if (this.activeChild) {
      try {
        this.activeChild.kill();
      } catch {
        // ignore
      }
      this.activeChild = null;
    }

    const typstBin = params.typstPath?.trim() || 'typst';
    const noteAbsPath = path.resolve(params.vaultPath, params.relPath);
    const noteDir = path.dirname(noteAbsPath);
    const seq = ++tempSeq;
    const tempInputPath = path.join(
      noteDir,
      `.snote-preview-${process.pid}-${seq}.typ`
    );
    const tempRoot = this.tempBaseDir || os.tmpdir();
    const tempOutDir = path.join(
      tempRoot,
      `snote-svg-${process.pid}-${seq}`
    );

    const { preamble, lineCount: preambleLineCount } = buildPreviewPreamble(
      params.previewMode,
      params.theme
    );
    const processedBody = preprocessTypstForPreview(
      params.content,
      params.relPath,
      params.allRelPaths,
      { theme: params.theme, forPdf: false }
    );
    const resolvedBody = await resolveRemoteImagesForTypst(
      processedBody,
      params.vaultPath
    );
    const fullSource = preamble + resolvedBody;

    try {
      await fs.mkdir(noteDir, { recursive: true });
      await fs.mkdir(tempOutDir, { recursive: true });
      await fs.writeFile(tempInputPath, fullSource, 'utf-8');

      const outPattern = path.join(tempOutDir, 'page-{0p}.svg');
      const args = [
        'compile',
        '--root',
        params.vaultPath,
        '--format',
        'svg',
        '--diagnostic-format',
        'short',
        tempInputPath,
        outPattern,
      ];

      const execResult = await this.runTypst(typstBin, args, noteDir);

      if (params.requestId < this.latestRequestId) {
        return {
          ok: false,
          pages: [],
          diagnostics: [],
          durationMs: Date.now() - started,
          cancelled: true,
        };
      }

      const diagnostics = parseTypstDiagnostics(
        execResult.stderr,
        tempInputPath,
        params.relPath,
        preambleLineCount
      );

      if (execResult.code !== 0) {
        if (diagnostics.length === 0 && execResult.stderr.trim()) {
          diagnostics.push({
            severity: 'error',
            file: params.relPath,
            line: 1,
            col: 1,
            message: execResult.stderr.trim(),
          });
        }
        return {
          ok: false,
          pages: [],
          diagnostics,
          durationMs: Date.now() - started,
        };
      }

      const files = await fs.readdir(tempOutDir);
      const pageFiles = files
        .filter((f) => /^page-\d+\.svg$/i.test(f))
        .sort((a, b) => {
          const na = Number.parseInt(a.replace(/\D+/g, ''), 10);
          const nb = Number.parseInt(b.replace(/\D+/g, ''), 10);
          return na - nb;
        });

      const pages: string[] = [];
      for (let idx = 0; idx < pageFiles.length; idx++) {
        const rawSvg = await fs.readFile(
          path.join(tempOutDir, pageFiles[idx]),
          'utf-8'
        );
        pages.push(scopeSvgIds(rawSvg, idx));
      }

      return {
        ok: true,
        pages,
        diagnostics,
        durationMs: Date.now() - started,
      };
    } catch (err) {
      return {
        ok: false,
        pages: [],
        diagnostics: [
          {
            severity: 'error',
            file: params.relPath,
            line: 1,
            col: 1,
            message: err instanceof Error ? err.message : String(err),
          },
        ],
        durationMs: Date.now() - started,
      };
    } finally {
      await fs.rm(tempInputPath, { force: true }).catch(() => {});
      await fs.rm(tempOutDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async exportPdf(params: {
    content: string;
    relPath: string;
    vaultPath: string;
    allRelPaths: string[];
    outputPath: string;
    typstPath?: string;
  }): Promise<ExportPdfResult> {
    const typstBin = params.typstPath?.trim() || 'typst';
    const noteAbsPath = path.resolve(params.vaultPath, params.relPath);
    const noteDir = path.dirname(noteAbsPath);
    const seq = ++tempSeq;
    const tempInputPath = path.join(
      noteDir,
      `.snote-pdf-${process.pid}-${seq}.typ`
    );

    const { preamble } = buildPreviewPreamble('paper', 'light');
    const processedBody = preprocessTypstForPreview(
      params.content,
      params.relPath,
      params.allRelPaths,
      { theme: 'light', forPdf: true }
    );
    const resolvedBody = await resolveRemoteImagesForTypst(
      processedBody,
      params.vaultPath
    );

    try {
      await fs.writeFile(tempInputPath, preamble + resolvedBody, 'utf-8');
      const result = await this.runTypst(
        typstBin,
        [
          'compile',
          '--root',
          params.vaultPath,
          '--format',
          'pdf',
          '--diagnostic-format',
          'short',
          tempInputPath,
          params.outputPath,
        ],
        noteDir
      );

      if (result.code !== 0) {
        return {
          ok: false,
          error: result.stderr.trim() || `typst exited with code ${result.code}`,
        };
      }

      return {
        ok: true,
        outputPath: params.outputPath,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await fs.rm(tempInputPath, { force: true }).catch(() => {});
    }
  }

  private runTypst(
    typstBin: string,
    args: string[],
    cwd: string
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        typstBin,
        args,
        {
          cwd,
          env: this.buildExecEnv(),
          maxBuffer: 32 * 1024 * 1024,
          timeout: 20000,
        },
        (error, stdout, stderr) => {
          if (this.activeChild === child) {
            this.activeChild = null;
          }
          if (error) {
            const errObj = error as NodeJS.ErrnoException & {
              code?: number | string;
              killed?: boolean;
            };
            if (errObj.code === 'ENOENT') {
              reject(
                new Error(
                  `找不到 Typst 编译器 (${typstBin})，请在设置中检查 Typst 路径`
                )
              );
              return;
            }
            const exitCode =
              typeof errObj.code === 'number' ? errObj.code : 1;
            resolve({
              code: exitCode,
              stdout: stdout ?? '',
              stderr: stderr || error.message,
            });
            return;
          }
          resolve({
            code: 0,
            stdout: stdout ?? '',
            stderr: stderr ?? '',
          });
        }
      );
      this.activeChild = child;
    });
  }
}
