import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RagService } from './ragService';
import { VaultService } from './vaultService';

describe('RagService persistence and GraphRAG query', () => {
  let tempVault = '';
  const vaultService = new VaultService();
  const ragService = new RagService();

  beforeAll(async () => {
    tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-rag-test-'));
    await fs.writeFile(
      path.join(tempVault, '哈密顿量.typ'),
      '= 哈密顿量\n\n哈密顿量对应系统的总能量算符，详见 [[拉格朗日量]]。\n',
      'utf-8'
    );
    await fs.writeFile(
      path.join(tempVault, '拉格朗日量.typ'),
      '= 拉格朗日量\n\n通过勒让德变换可以从拉格朗日量得到正则动量与能量函数。\n',
      'utf-8'
    );
  });

  afterAll(async () => {
    vaultService.dispose();
    if (tempVault) {
      await fs.rm(tempVault, { recursive: true, force: true });
    }
  });

  it('persists bidirectional link chunks into .snote-rag/index.json and queries with neighbor boost', async () => {
    const index = await vaultService.openVault(tempVault);
    const stats = await ragService.syncFromVault(
      tempVault,
      index,
      vaultService.getRawContentsMap()
    );

    expect(stats.noteCount).toBe(2);
    expect(stats.chunkCount).toBe(2);
    expect(stats.linkEdgeCount).toBe(1);
    expect(stats.embeddingMode).toBe('local');

    const storedRaw = await fs.readFile(stats.storePath, 'utf-8');
    const storedJson = JSON.parse(storedRaw) as { chunks: unknown[] };
    expect(storedJson.chunks.length).toBe(2);

    const queryRes = await ragService.query(tempVault, '哈密顿量', {
      topK: 5,
      includeLinkedNeighbors: true,
    });
    expect(queryRes.hits.length).toBe(2);
    expect(queryRes.hits[0].chunk.noteName).toBe('哈密顿量');
    expect(queryRes.hits[1].chunk.noteName).toBe('拉格朗日量');
    expect(queryRes.hits[1].viaLinkedFrom).toBe('哈密顿量');

    const askRes = await ragService.ask(tempVault, '哈密顿量怎么来');
    expect(askRes.mode).toBe('local');
    expect(askRes.answer).toContain('[[哈密顿量]]');
  });
});
