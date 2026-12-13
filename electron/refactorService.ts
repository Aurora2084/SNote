import type {
  AppSettings,
  LlmRefactorRequest,
  LlmRefactorResult,
  VaultIndex,
} from '../shared/types';
import {
  extractJsonObject,
  validateAndApplyLinkSuggestions,
  type RawLlmSuggestionInput,
} from '../shared/refactor';
import { normalizeRelPath } from '../shared/wikilink';
import type { RagService } from './ragService';

export const DEEPSEEK_DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash';

export class RefactorService {
  constructor(
    private ragService: RagService,
    private fetchImpl: typeof fetch = fetch
  ) {}

  private buildDocQuery(relPath: string, content: string): string {
    const clean = content
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\$[^$\n]+\$/g, ' ')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    const base = relPath.replace(/\.typ$/i, '');
    return `${base} ${clean.slice(0, 800)}`.trim();
  }

  async refactorNote(params: {
    vaultPath: string;
    index: VaultIndex;
    rawContents: Record<string, string>;
    request: LlmRefactorRequest;
    settings: AppSettings;
  }): Promise<LlmRefactorResult> {
    const { vaultPath, index, rawContents, request, settings } = params;
    const baseUrl = (
      settings.ragApiBaseUrl.trim() || DEEPSEEK_DEFAULT_BASE_URL
    ).replace(/\/+$/, '');
    const model = settings.ragChatModel.trim() || DEEPSEEK_DEFAULT_MODEL;
    const apiKey =
      settings.ragApiKey.trim() || process.env.DEEPSEEK_API_KEY?.trim() || '';

    if (!apiKey) {
      return {
        ok: false,
        mode: request.mode,
        model,
        ragChunksUsed: 0,
        summary: '',
        originalContent: request.content,
        refactoredContent: request.content,
        suggestions: [],
        missingApiKey: true,
        error:
          '请先在设置中填写 DeepSeek API Key（或设置环境变量 DEEPSEEK_API_KEY）',
      };
    }

    // Ensure RAG index is populated from .snote-rag/index.json
    const currentStats = await this.ragService.getStats(vaultPath);
    if (currentStats.chunkCount === 0 && Object.keys(index.notes).length > 0) {
      await this.ragService.syncFromVault(vaultPath, index, rawContents, settings);
    }

    const queryStr = this.buildDocQuery(request.relPath, request.content);
    const ragRes = await this.ragService.query(
      vaultPath,
      queryStr,
      { topK: 16, includeLinkedNeighbors: true },
      settings
    );

    const normSelf = normalizeRelPath(request.relPath).toLowerCase();
    const externalRagHits = ragRes.hits
      .filter((h) => normalizeRelPath(h.chunk.noteRelPath).toLowerCase() !== normSelf)
      .slice(0, 10);

    const ragContextText =
      externalRagHits.length > 0
        ? externalRagHits
            .map((h, i) => {
              const via = h.viaLinkedFrom
                ? `（双链扩展自 [[${h.viaLinkedFrom}]]）`
                : '';
              const body =
                h.chunk.text.length > 420
                  ? `${h.chunk.text.slice(0, 420)}…`
                  : h.chunk.text;
              return `[RAG #${i + 1}] 目标笔记: "${h.chunk.noteName}" (路径: ${h.chunk.noteRelPath}, 标题: ${h.chunk.heading})${via}\n${body}`;
            })
            .join('\n\n')
        : '（暂无其他相关 RAG 切片）';

    const notesCatalog = Object.values(index.notes)
      .filter((n) => normalizeRelPath(n.relPath).toLowerCase() !== normSelf)
      .map((n) => {
        const heads = n.headings
          .slice(0, 5)
          .map((h) => h.text)
          .join(' / ');
        return `- name: "${n.name}", path: "${n.relPath}", title: "${n.title}"${heads ? `, headings: [${heads}]` : ''}`;
      })
      .join('\n');

    const numberedDoc = request.content
      .split(/\r?\n/)
      .map((line, idx) => `${idx + 1}: ${line}`)
      .join('\n');

    const systemPrompt =
      request.mode === 'link-only'
        ? [
            '你是 SNote 的 Typst 双链知识库重构助手。',
            '任务：阅读当前 Typst 笔记，结合提供的 RAG 知识库切片与已有笔记列表，找出正文中可与已有笔记建立双向链接（[[目标笔记]] 或 [[目标笔记|原文词]]）的术语、概念或短语。',
            '严格规则：',
            '1. 只能链接到【已有笔记列表】中真实存在的笔记（使用其 name 或 path），严禁编造不存在的笔记名。',
            '2. 绝对不要挑选数学公式 $...$ 内部、代码块 ```...``` 或 `...` 内部、注释 // /* */ 内部、或已经是 [[...]] 双链中的词。',
            '3. phrase 必须是当前文档中逐字存在的精确子串（不要改写 phrase）。',
            '4. 必须严格输出合法 JSON 对象，格式如下：',
            '{"summary":"一句话总结本次关联建议","suggestions":[{"phrase":"原文精确词","target":"已有笔记name或path","lineHint":5,"reason":"结合RAG切片说明为何关联"}]}',
          ].join('\n')
        : [
            '你是 SNote 的 Typst 双链知识库重构助手。',
            '任务：在严格保留原意、所有 Typst 数学公式 ($...$)、代码块、图片引用和已有 [[双链]] 的前提下，结合 RAG 知识库切片优化当前 Typst 文档的结构、排版与清晰度，并将正文中相关概念自动关联到【已有笔记列表】中的 [[目标笔记|原文词]] 或 [[目标笔记]]。',
            '严格规则：',
            '1. 只能链接到【已有笔记列表】中真实存在的笔记，严禁编造不存在的笔记名。',
            '2. 不要破坏 Typst 语法（标题使用 = / ==，加粗 *...*，列表 - / +）。',
            '3. 必须严格输出合法 JSON 对象，格式如下：',
            '{"summary":"简要说明重构与双链关联内容","refactoredContent":"重构后的完整Typst源码","suggestions":[{"phrase":"关联的词","target":"已有笔记name或path","lineHint":1,"reason":"关联原因"}]}',
          ].join('\n');

    const userPrompt = [
      `当前笔记路径：${request.relPath}`,
      request.customInstruction?.trim()
        ? `用户额外要求：${request.customInstruction.trim()}`
        : '',
      '',
      '【已有笔记列表（仅允许链接到以下笔记）】',
      notesCatalog || '（无其他笔记）',
      '',
      '【从 .snote-rag 检索到的相关双链知识片段】',
      ragContextText,
      '',
      '【当前 Typst 笔记内容（带行号）】',
      numberedDoc,
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    try {
      const resp = await this.fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(60000),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return {
          ok: false,
          mode: request.mode,
          model,
          ragChunksUsed: externalRagHits.length,
          summary: '',
          originalContent: request.content,
          refactoredContent: request.content,
          suggestions: [],
          error: `大模型接口返回 ${resp.status}: ${errText.slice(0, 240) || resp.statusText}`,
        };
      }

      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = data.choices?.[0]?.message?.content ?? '';
      const parsed = extractJsonObject(rawContent);

      if (!parsed) {
        return {
          ok: false,
          mode: request.mode,
          model,
          ragChunksUsed: externalRagHits.length,
          summary: '',
          originalContent: request.content,
          refactoredContent: request.content,
          suggestions: [],
          error: '大模型未返回可解析的 JSON 重构结果',
        };
      }

      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : '已完成分析';

      const rawSugs: RawLlmSuggestionInput[] = Array.isArray(parsed.suggestions)
        ? parsed.suggestions
            .filter(
              (s): s is Record<string, unknown> =>
                Boolean(s) && typeof s === 'object'
            )
            .map((s) => ({
              phrase: typeof s.phrase === 'string' ? s.phrase : '',
              target: typeof s.target === 'string' ? s.target : '',
              lineHint:
                typeof s.lineHint === 'number' ? s.lineHint : undefined,
              reason: typeof s.reason === 'string' ? s.reason : '',
            }))
        : [];

      if (request.mode === 'link-only') {
        const validated = validateAndApplyLinkSuggestions(
          request.content,
          rawSugs,
          request.relPath,
          index.notes
        );

        return {
          ok: true,
          mode: request.mode,
          model,
          ragChunksUsed: externalRagHits.length,
          summary,
          originalContent: request.content,
          refactoredContent: validated.refactoredContent,
          suggestions: validated.suggestions,
        };
      }

      // full-refactor mode
      let nextBody =
        typeof parsed.refactoredContent === 'string' &&
        parsed.refactoredContent.trim()
          ? parsed.refactoredContent
          : request.content;

      // Also apply any unapplied suggestions cleanly onto nextBody
      const validated = validateAndApplyLinkSuggestions(
        nextBody,
        rawSugs,
        request.relPath,
        index.notes
      );
      nextBody = validated.refactoredContent;

      return {
        ok: true,
        mode: request.mode,
        model,
        ragChunksUsed: externalRagHits.length,
        summary,
        originalContent: request.content,
        refactoredContent: nextBody,
        suggestions: validated.suggestions,
      };
    } catch (err) {
      return {
        ok: false,
        mode: request.mode,
        model,
        ragChunksUsed: externalRagHits.length,
        summary: '',
        originalContent: request.content,
        refactoredContent: request.content,
        suggestions: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
