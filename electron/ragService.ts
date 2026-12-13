import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AppSettings,
  RagAskResult,
  RagChunk,
  RagQueryResult,
  RagStats,
  VaultIndex,
} from '../shared/types';
import {
  buildIdfMap,
  buildLocalVector,
  chunkTypstNote,
  rankRagChunks,
  tokenizeForRag,
} from '../shared/rag';

interface PersistedRagIndex {
  version: 1;
  updatedAt: number;
  embeddingMode: 'local' | 'api';
  noteCount: number;
  linkEdgeCount: number;
  idf: Record<string, number>;
  chunks: RagChunk[];
}

export class RagService {
  private cachedStorePath = '';
  private cachedStore: PersistedRagIndex | null = null;
  private storePathResolver: ((vaultPath: string) => string) | null = null;

  setStorePathResolver(resolver: ((vaultPath: string) => string) | null): void {
    this.storePathResolver = resolver;
    this.cachedStorePath = '';
    this.cachedStore = null;
  }

  private getStorePath(vaultPath: string): string {
    if (this.storePathResolver) {
      return this.storePathResolver(vaultPath);
    }
    return path.join(vaultPath, '.snote-rag', 'index.json');
  }

  private toStats(vaultPath: string, store: PersistedRagIndex | null): RagStats {
    return {
      noteCount: store?.noteCount ?? 0,
      chunkCount: store?.chunks.length ?? 0,
      linkEdgeCount: store?.linkEdgeCount ?? 0,
      embeddingMode: store?.embeddingMode ?? 'local',
      storePath: vaultPath ? this.getStorePath(vaultPath) : '',
      updatedAt: store?.updatedAt ?? null,
    };
  }

  private async loadStore(vaultPath: string): Promise<PersistedRagIndex | null> {
    if (!vaultPath) return null;
    const storePath = this.getStorePath(vaultPath);
    if (this.cachedStorePath === storePath && this.cachedStore) {
      return this.cachedStore;
    }
    try {
      const raw = await fs.readFile(storePath, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedRagIndex;
      if (parsed && Array.isArray(parsed.chunks)) {
        this.cachedStorePath = storePath;
        this.cachedStore = parsed;
        return parsed;
      }
    } catch {
      // not initialized yet
    }
    return null;
  }

  private async fetchApiEmbeddings(
    texts: string[],
    settings: Pick<AppSettings, 'ragApiBaseUrl' | 'ragApiKey' | 'ragEmbeddingModel'>
  ): Promise<number[][] | null> {
    const baseUrl = settings.ragApiBaseUrl.trim().replace(/\/+$/, '');
    const model = settings.ragEmbeddingModel.trim();
    if (!baseUrl || !model || texts.length === 0) return null;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (settings.ragApiKey.trim()) {
        headers.Authorization = `Bearer ${settings.ragApiKey.trim()}`;
      }

      const res = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, input: texts }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        data?: Array<{ index?: number; embedding?: number[] }>;
      };
      if (!Array.isArray(json.data) || json.data.length !== texts.length) {
        return null;
      }
      const sorted = [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      return sorted.map((d) => (Array.isArray(d.embedding) ? d.embedding : []));
    } catch {
      return null;
    }
  }

  async syncFromVault(
    vaultPath: string,
    index: VaultIndex,
    rawContents: Record<string, string>,
    settings?: Pick<
      AppSettings,
      'ragApiBaseUrl' | 'ragApiKey' | 'ragEmbeddingModel'
    >
  ): Promise<RagStats> {
    if (!vaultPath) {
      return this.toStats('', null);
    }

    const prevStore = await this.loadStore(vaultPath);
    const prevByHash = new Map<string, RagChunk>();
    if (prevStore) {
      for (const c of prevStore.chunks) {
        prevByHash.set(c.contentHash, c);
      }
    }

    const allRelPaths = Object.keys(index.notes);
    const rawChunks = [];
    for (const relPath of allRelPaths) {
      const note = index.notes[relPath];
      const content = rawContents[relPath] ?? '';
      const backlinks = index.backlinks[relPath] ?? [];
      rawChunks.push(
        ...chunkTypstNote({
          note,
          content,
          allRelPaths,
          backlinks,
        })
      );
    }

    const tokenLists = rawChunks.map((c) =>
      tokenizeForRag(`${c.noteName} ${c.heading} ${c.text}`)
    );
    const idf = buildIdfMap(tokenLists);

    const apiConfigured = Boolean(
      settings?.ragApiBaseUrl.trim() && settings?.ragEmbeddingModel.trim()
    );

    const apiVectors = new Map<string, number[]>();
    if (apiConfigured && settings) {
      const missing: Array<{ id: string; text: string }> = [];
      for (const c of rawChunks) {
        const cached = prevByHash.get(c.contentHash);
        if (cached && cached.embeddingSource === 'api' && cached.vector.length > 0) {
          apiVectors.set(c.id, cached.vector);
        } else {
          missing.push({
            id: c.id,
            text: `${c.noteTitle} / ${c.heading}\n${c.text}`,
          });
        }
      }

      // Batch up to 32 chunks per API call
      for (let i = 0; i < missing.length; i += 32) {
        const batch = missing.slice(i, i + 32);
        const embeddings = await this.fetchApiEmbeddings(
          batch.map((b) => b.text),
          settings
        );
        if (embeddings) {
          for (let j = 0; j < batch.length; j++) {
            if (embeddings[j].length > 0) {
              apiVectors.set(batch[j].id, embeddings[j]);
            }
          }
        }
      }
    }

    const finalChunks: RagChunk[] = rawChunks.map((c, idx) => {
      const apiVec = apiVectors.get(c.id);
      if (apiVec && apiVec.length > 0) {
        return {
          ...c,
          vector: apiVec,
          embeddingSource: 'api',
        };
      }
      return {
        ...c,
        vector: buildLocalVector(tokenLists[idx], idf),
        embeddingSource: 'local',
      };
    });

    const linkEdgeCount = index.graph.edges.length;
    const store: PersistedRagIndex = {
      version: 1,
      updatedAt: Date.now(),
      embeddingMode:
        finalChunks.length > 0 && finalChunks.every((c) => c.embeddingSource === 'api')
          ? 'api'
          : 'local',
      noteCount: allRelPaths.length,
      linkEdgeCount,
      idf,
      chunks: finalChunks,
    };

    const storePath = this.getStorePath(vaultPath);
    await fs.mkdir(path.dirname(storePath), { recursive: true });
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
    await fs.rename(tmpPath, storePath);

    this.cachedStorePath = storePath;
    this.cachedStore = store;
    return this.toStats(vaultPath, store);
  }

  async getStats(vaultPath: string): Promise<RagStats> {
    const store = await this.loadStore(vaultPath);
    return this.toStats(vaultPath, store);
  }

  async query(
    vaultPath: string,
    query: string,
    options?: { topK?: number; includeLinkedNeighbors?: boolean },
    settings?: Pick<
      AppSettings,
      'ragApiBaseUrl' | 'ragApiKey' | 'ragEmbeddingModel'
    >
  ): Promise<RagQueryResult> {
    const started = Date.now();
    const store = await this.loadStore(vaultPath);
    if (!store) {
      return {
        hits: [],
        stats: this.toStats(vaultPath, null),
        durationMs: Date.now() - started,
      };
    }

    let queryEmbedding: number[] | undefined;
    if (
      store.embeddingMode === 'api' &&
      settings?.ragApiBaseUrl.trim() &&
      settings?.ragEmbeddingModel.trim()
    ) {
      const embRes = await this.fetchApiEmbeddings([query], settings);
      if (embRes && embRes[0] && embRes[0].length > 0) {
        queryEmbedding = embRes[0];
      }
    }

    const hits = rankRagChunks(query, store.chunks, store.idf, {
      topK: options?.topK ?? 8,
      includeLinkedNeighbors: options?.includeLinkedNeighbors ?? true,
      queryEmbedding,
    });

    return {
      hits,
      stats: this.toStats(vaultPath, store),
      durationMs: Date.now() - started,
    };
  }

  async ask(
    vaultPath: string,
    question: string,
    options?: { topK?: number; includeLinkedNeighbors?: boolean },
    settings?: Pick<
      AppSettings,
      'ragApiBaseUrl' | 'ragApiKey' | 'ragEmbeddingModel' | 'ragChatModel'
    >
  ): Promise<RagAskResult> {
    const queryRes = await this.query(vaultPath, question, options, settings);
    const hits = queryRes.hits;

    const contextBlocks = hits.map((h, idx) => {
      const linksMeta = [
        h.chunk.outgoingLinks.length > 0
          ? `出链: ${h.chunk.outgoingLinks.join(', ')}`
          : '',
        h.chunk.incomingLinks.length > 0
          ? `反链: ${h.chunk.incomingLinks.join(', ')}`
          : '',
        h.viaLinkedFrom ? `图谱双链扩展自: ${h.viaLinkedFrom}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      return `[片段 ${idx + 1}] [[${h.chunk.noteName}#${h.chunk.heading}]] (L${h.chunk.startLine}-${h.chunk.endLine})${linksMeta ? `\n(${linksMeta})` : ''}\n${h.chunk.text}`;
    });

    const promptContext = contextBlocks.join('\n\n---\n\n');

    const baseUrl = settings?.ragApiBaseUrl.trim().replace(/\/+$/, '') ?? '';
    const chatModel = settings?.ragChatModel.trim() ?? '';

    if (baseUrl && chatModel && hits.length > 0) {
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (settings?.ragApiKey.trim()) {
          headers.Authorization = `Bearer ${settings.ragApiKey.trim()}`;
        }

        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: chatModel,
            temperature: 0.2,
            messages: [
              {
                role: 'system',
                content:
                  '你是 SNote 双链知识库助手。请严格基于提供的 Typst 笔记片段和双链关联上下文回答问题，并使用 [[笔记名]] 标注引用来源。',
              },
              {
                role: 'user',
                content: `问题：${question}\n\n检索到的双链知识库片段：\n${promptContext}`,
              },
            ],
          }),
          signal: AbortSignal.timeout(30000),
        });

        if (resp.ok) {
          const data = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const answer = data.choices?.[0]?.message?.content?.trim();
          if (answer) {
            return {
              answer,
              mode: 'llm',
              hits,
              promptContext,
            };
          }
        }
      } catch {
        // Fallback smoothly to local grounded digest
      }
    }

    if (hits.length === 0) {
      return {
        answer: '在当前双链知识库中未检索到与该问题直接相关的片段。',
        mode: 'local',
        hits: [],
        promptContext: '',
      };
    }

    const summaryLines = hits.slice(0, 4).map((h, i) => {
      const via = h.viaLinkedFrom ? `（通过 [[${h.viaLinkedFrom}]] 双链关联）` : '';
      const preview =
        h.chunk.text.length > 160
          ? `${h.chunk.text.slice(0, 160)}…`
          : h.chunk.text;
      return `${i + 1}. [[${h.chunk.noteName}]] · ${h.chunk.heading}${via}\n   ${preview.replace(/\r?\n/g, ' ')}`;
    });

    return {
      answer: `已结合双链关系检索到 ${hits.length} 个相关片段（本地离线模式，可在设置中配置 LLM 接口生成综合回答）：\n\n${summaryLines.join('\n\n')}`,
      mode: 'local',
      hits,
      promptContext,
    };
  }
}
