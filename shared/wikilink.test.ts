import { describe, expect, it } from 'vitest';
import {
  extractHeadings,
  extractTitle,
  extractWikilinks,
  findUnlinkedMentions,
  preprocessTypstForPreview,
  resolveWikilinkTarget,
  rewriteWikilinksOnRename,
} from './wikilink';

describe('wikilink engine', () => {
  it('extracts basic, aliased, heading, and Chinese wikilinks while ignoring code, math, and comments', () => {
    const content = [
      '= 测试笔记',
      '正文链接 [[量子力学基础]] 和 [[哈密顿量与算符#谱分解|哈密顿算符]]。',
      '行内代码 `[[NotALink]]` 与公式 $a + [[MathNotLink]]$ 应被忽略。',
      '// 行注释 [[CommentLink]] 应被忽略',
      '/* 外层注释 /* 嵌套 [[NestedCommentLink]] */ [[StillComment]] */',
      '```typst',
      '[[FencedCodeLink]]',
      '```',
      '结尾链接 [[数学/线性代数#谱定理]]。',
    ].join('\n');

    const links = extractWikilinks(content);
    expect(links.map((l) => l.target)).toEqual([
      '量子力学基础',
      '哈密顿量与算符',
      '数学/线性代数',
    ]);
    expect(links[1].heading).toBe('谱分解');
    expect(links[1].alias).toBe('哈密顿算符');
    expect(links[1].displayText).toBe('哈密顿算符');
    expect(links[2].heading).toBe('谱定理');
    expect(links[2].displayText).toBe('数学/线性代数#谱定理');
  });

  it('resolves wikilinks using exact path, relative folder, unique basename, and case-insensitivity', () => {
    const allPaths = [
      '欢迎使用 SNote.typ',
      '数学/线性代数.typ',
      '物理/量子力学.typ',
      'Daily/2026-12-12.typ',
      'Notes/Intro.typ',
    ];

    expect(
      resolveWikilinkTarget('线性代数', '物理/量子力学.typ', allPaths)
    ).toBe('数学/线性代数.typ');

    expect(
      resolveWikilinkTarget('数学/线性代数', '欢迎使用 SNote.typ', allPaths)
    ).toBe('数学/线性代数.typ');

    expect(
      resolveWikilinkTarget('intro', '欢迎使用 SNote.typ', allPaths)
    ).toBe('Notes/Intro.typ');

    expect(
      resolveWikilinkTarget('不存在的笔记', '欢迎使用 SNote.typ', allPaths)
    ).toBeNull();
  });

  it('preprocesses wikilinks safely into Typst #link calls and clean PDF text', () => {
    const allPaths = ['量子力学基础.typ'];
    const content = '参考 [[量子力学基础|量子 "QM" 笔记]] 以及 [[未创建\\笔记]]。';

    const svgSource = preprocessTypstForPreview(content, 'index.typ', allPaths, {
      theme: 'dark',
    });
    expect(svgSource).toContain('snote://open?target=');
    expect(svgSource).toContain('resolved=1');
    expect(svgSource).toContain('resolved=0');
    expect(svgSource).toContain('量子 \\"QM\\" 笔记');
    expect(svgSource).toContain('未创建\\\\笔记');

    const pdfSource = preprocessTypstForPreview(content, 'index.typ', allPaths, {
      theme: 'light',
      forPdf: true,
    });
    expect(pdfSource).not.toContain('snote://');
    expect(pdfSource).toContain('#text(fill: rgb("#2563eb"), "量子 \\"QM\\" 笔记")');
  });

  it('rewrites wikilinks across vault on rename while preserving headings, aliases, and ignored blocks', () => {
    const content = [
      '详见 [[旧笔记#第二章|参考资料]] 与 [[旧笔记]]。',
      '`[[旧笔记]]` 在代码块中保持不变。',
    ].join('\n');

    const afterPaths = ['新笔记.typ', '其他.typ'];
    const res = rewriteWikilinksOnRename(
      content,
      '旧笔记.typ',
      '新笔记.typ',
      '其他.typ',
      afterPaths
    );

    expect(res.changed).toBe(true);
    expect(res.content).toContain('[[新笔记#第二章|参考资料]]');
    expect(res.content).toContain('[[新笔记]]');
    expect(res.content).toContain('`[[旧笔记]]`');
  });

  it('detects unlinked mentions outside existing wikilinks and code/math', () => {
    const mentions = findUnlinkedMentions(
      '量子力学基础.typ',
      '量子力学基础',
      '量子力学基础',
      {
        '量子力学基础.typ': {
          relPath: '量子力学基础.typ',
          name: '量子力学基础',
          title: '量子力学基础',
          content: '= 量子力学基础\n自我提及量子力学基础不算。',
        },
        'A.typ': {
          relPath: 'A.typ',
          name: 'A',
          title: 'A',
          content:
            '这里提到了量子力学基础，但前面 [[量子力学基础]] 已链接，且 `量子力学基础` 在代码里。',
        },
      }
    );

    expect(mentions).toHaveLength(1);
    expect(mentions[0].sourceRelPath).toBe('A.typ');
    expect(mentions[0].matchedText).toBe('量子力学基础');
  });

  it('extracts Typst headings and title ignoring code blocks', () => {
    const content = [
      '```typst',
      '= 假标题',
      '```',
      '= 真正标题 <intro>',
      '== 二级章节',
    ].join('\n');

    const headings = extractHeadings(content);
    expect(headings).toEqual([
      { level: 1, text: '真正标题', line: 4 },
      { level: 2, text: '二级章节', line: 5 },
    ]);
    expect(extractTitle(content, 'Fallback')).toBe('真正标题');
  });
});
