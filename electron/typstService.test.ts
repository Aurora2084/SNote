import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TypstService } from './typstService';

describe('TypstService CLI integration', () => {
  let tempVault = '';
  const service = new TypstService();

  beforeAll(async () => {
    tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-typst-test-'));
    await fs.writeFile(path.join(tempVault, '量子力学基础.typ'), '= 量子力学基础\n', 'utf-8');
    await fs.writeFile(path.join(tempVault, 'NoteA.typ'), '= NoteA\n', 'utf-8');
  });

  afterAll(async () => {
    if (tempVault) {
      await fs.rm(tempVault, { recursive: true, force: true });
    }
  });

  it('compiles Typst note with Chinese text, math, and wikilinks into scoped SVGs', async () => {
    const content = [
      '= 测试文档',
      '',
      '链接到 [[量子力学基础|QM]] 以及 [[未创建页面]]，公式 $E = m c^2$。',
      '',
      '#pagebreak()',
      '',
      '第二页引用 [[NoteA]]。',
    ].join('\n');

    const res = await service.compilePreview({
      content,
      relPath: 'NoteA.typ',
      vaultPath: tempVault,
      allRelPaths: ['量子力学基础.typ', 'NoteA.typ'],
      previewMode: 'note',
      theme: 'dark',
      requestId: 1,
    });

    expect(res.ok).toBe(true);
    expect(res.pages.length).toBe(2);
    expect(res.pages[0]).toContain('snote://open?target=');
    expect(res.pages[0]).toContain('id="p0_');
    expect(res.pages[1]).toContain('id="p1_');
    expect(res.pages[1]).toContain('snote://open?target=NoteA');
  });

  it('subtracts preamble line offset when reporting Typst compile errors', async () => {
    const badContent = [
      '= 正常标题',
      '第二行正常内容',
      '#unknown_function_call()',
    ].join('\n');

    const res = await service.compilePreview({
      content: badContent,
      relPath: 'NoteA.typ',
      vaultPath: tempVault,
      allRelPaths: ['量子力学基础.typ', 'NoteA.typ'],
      previewMode: 'note',
      theme: 'dark',
      requestId: 2,
    });

    expect(res.ok).toBe(false);
    expect(res.diagnostics.length).toBeGreaterThan(0);
    expect(res.diagnostics[0].line).toBe(3);
    expect(res.diagnostics[0].file).toBe('NoteA.typ');
  });

  it('exports Chinese PDF using static MicrosoftYaHei font without variable CJK fonts', async () => {
    const outPdf = path.join(tempVault, 'chinese-export.pdf');
    const content = [
      '= 欢迎使用 SNote 导出测试',
      '',
      '这是一段包含中英文混排、行内代码 `[[wikilink]]` 与公式 $E = m c^2$ 的笔记，并引用 [[量子力学基础|量子力学]]。',
    ].join('\n');

    const res = await service.exportPdf({
      content,
      relPath: 'NoteA.typ',
      vaultPath: tempVault,
      allRelPaths: ['量子力学基础.typ', 'NoteA.typ'],
      outputPath: outPdf,
    });

    expect(res.ok).toBe(true);
    const pdfBuf = await fs.readFile(outPdf);
    const pdfText = pdfBuf.toString('latin1');
    expect(pdfText.startsWith('%PDF-')).toBe(true);
    const fontsOutput = execFileSync('typst', ['fonts'], { encoding: 'utf-8' });
    if (/Microsoft YaHei/i.test(fontsOutput)) {
      expect(pdfText).toContain('MicrosoftYaHei');
    }
    expect(pdfText).not.toContain('NotoSerifCJK');
    expect(pdfText).not.toContain('NotoSansSC');
  });
});
