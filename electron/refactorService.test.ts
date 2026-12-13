import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RagService } from './ragService';
import { RefactorService } from './refactorService';
import { DEFAULT_SETTINGS } from './settingsService';
import { VaultService } from './vaultService';

describe('RefactorService with DeepSeek defaults & RAG context', () => {
  let tempVault = '';
  const vaultService = new VaultService();
  const ragService = new RagService();

  beforeAll(async () => {
    tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-refactor-test-'));
    await fs.writeFile(
      path.join(tempVault, '波函数.typ'),
      '= 波函数\n\n量子力学中态矢量的能量由能量算符决定，本征值对应测量结果。\n',
      'utf-8'
    );
    await fs.writeFile(
      path.join(tempVault, '哈密顿量.typ'),
      '= 哈密顿量\n\n哈密顿量即系统的总能量算符，用于描述定态本征方程。\n',
      'utf-8'
    );
  });

  afterAll(async () => {
    vaultService.dispose();
    if (tempVault) {
      await fs.rm(tempVault, { recursive: true, force: true });
    }
  });

  it('returns missingApiKey when no key is configured without making network calls', async () => {
    const index = await vaultService.openVault(tempVault);
    let fetchCalled = false;
    const service = new RefactorService(ragService, (async () => {
      fetchCalled = true;
      throw new Error('should not call fetch');
    }) as typeof fetch);

    const prevEnv = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const res = await service.refactorNote({
        vaultPath: tempVault,
        index,
        rawContents: vaultService.getRawContentsMap(),
        request: {
          relPath: '波函数.typ',
          content: await vaultService.readNote('波函数.typ'),
          mode: 'link-only',
        },
        settings: { ...DEFAULT_SETTINGS, ragApiKey: '' },
      });

      expect(res.ok).toBe(false);
      expect(res.missingApiKey).toBe(true);
      expect(fetchCalled).toBe(false);
    } finally {
      if (prevEnv !== undefined) process.env.DEEPSEEK_API_KEY = prevEnv;
    }
  });

  it('defaults to DeepSeek endpoint/model, reads RAG chunks, and links concepts safely', async () => {
    const index = await vaultService.openVault(tempVault);
    await ragService.syncFromVault(
      tempVault,
      index,
      vaultService.getRawContentsMap()
    );

    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};

    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: '根据 RAG 索引将“能量算符”关联到《哈密顿量》。',
                  suggestions: [
                    {
                      phrase: '能量算符',
                      target: '哈密顿量',
                      lineHint: 3,
                      reason: '哈密顿量笔记中定义了系统的总能量算符',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const service = new RefactorService(ragService, mockFetch);
    const content = await vaultService.readNote('波函数.typ');
    const res = await service.refactorNote({
      vaultPath: tempVault,
      index,
      rawContents: vaultService.getRawContentsMap(),
      request: {
        relPath: '波函数.typ',
        content,
        mode: 'link-only',
      },
      settings: {
        ...DEFAULT_SETTINGS,
        ragApiKey: 'sk-test-deepseek',
      },
    });

    expect(capturedUrl).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(capturedBody.model).toBe('deepseek-flash');
    const msgs = capturedBody.messages as Array<{ role: string; content: string }>;
    expect(msgs[1].content).toContain('.snote-rag');
    expect(msgs[1].content).toContain('哈密顿量');

    expect(res.ok).toBe(true);
    expect(res.ragChunksUsed).toBeGreaterThanOrEqual(1);
    expect(res.suggestions).toHaveLength(1);
    expect(res.refactoredContent).toContain('[[哈密顿量|能量算符]]');
  });
});
