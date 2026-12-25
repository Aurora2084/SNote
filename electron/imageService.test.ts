import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PICGO_SERVER_URL,
  normalizePicgoUploadUrl,
  resolveRemoteImagesForTypst,
  saveImageToVault,
  testPicgoServer,
  uploadImageViaPicgo,
} from './imageService';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

describe('imageService', () => {
  let tempVault: string;

  beforeEach(async () => {
    tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-img-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempVault, { recursive: true, force: true });
  });

  it('normalizes PicGo server URLs cleanly', () => {
    expect(normalizePicgoUploadUrl()).toBe(DEFAULT_PICGO_SERVER_URL);
    expect(normalizePicgoUploadUrl('  ')).toBe(DEFAULT_PICGO_SERVER_URL);
    expect(normalizePicgoUploadUrl('127.0.0.1:36677')).toBe(
      'http://127.0.0.1:36677/upload'
    );
    expect(normalizePicgoUploadUrl('http://127.0.0.1:36677/')).toBe(
      'http://127.0.0.1:36677/upload'
    );
    expect(normalizePicgoUploadUrl('http://127.0.0.1:36677/custom-upload')).toBe(
      'http://127.0.0.1:36677/custom-upload'
    );
    expect(() => normalizePicgoUploadUrl('ftp://127.0.0.1:36677')).toThrow();
  });

  it('saves images to custom vault directory without overwriting and blocks traversal', async () => {
    const first = await saveImageToVault(tempVault, {
      dataUrl: TINY_PNG_DATA_URL,
      filename: 'diagram.png',
      targetDir: 'Images/Sub',
    });
    expect(first.relPath).toBe('Images/Sub/diagram.png');
    const savedStat = await fs.stat(first.absPath);
    expect(savedStat.size).toBeGreaterThan(0);

    const second = await saveImageToVault(tempVault, {
      dataUrl: TINY_PNG_DATA_URL,
      filename: 'diagram.png',
      targetDir: 'Images/Sub',
    });
    expect(second.relPath).toBe('Images/Sub/diagram-1.png');

    await expect(
      saveImageToVault(tempVault, {
        dataUrl: TINY_PNG_DATA_URL,
        filename: 'evil.png',
        targetDir: '../outside',
      })
    ).rejects.toThrow();
  });

  it('uploads image via PicGo-Server, cleans up temp file, and pre-caches for Typst', async () => {
    let seenTempPath = '';
    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { list?: string[] };
      seenTempPath = body.list?.[0] ?? '';
      const existsDuringUpload = await fs
        .stat(seenTempPath)
        .then(() => true)
        .catch(() => false);
      expect(existsDuringUpload).toBe(true);

      return new Response(
        JSON.stringify({
          success: true,
          result: ['https://cdn.example.com/img/test-shot.png'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const okRes = await uploadImageViaPicgo({
      dataUrl: TINY_PNG_DATA_URL,
      filename: 'shot.png',
      serverUrl: 'http://127.0.0.1:36677/upload',
      vaultPath: tempVault,
      tempBaseDir: tempVault,
      fetchImpl: mockFetch,
    });

    expect(okRes.ok).toBe(true);
    expect(okRes.url).toBe('https://cdn.example.com/img/test-shot.png');
    expect(okRes.cachedRelPath).toMatch(
      /^\.snote-cache\/remote-images\/[a-f0-9]+\.png$/
    );

    const tempStillExists = await fs
      .stat(seenTempPath)
      .then(() => true)
      .catch(() => false);
    expect(tempStillExists).toBe(false);

    const failResponseFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ success: false, message: 'Token invalid' }),
          { status: 500 }
        )
    ) as unknown as typeof fetch;

    const failRes = await uploadImageViaPicgo({
      dataUrl: TINY_PNG_DATA_URL,
      filename: 'shot.png',
      fetchImpl: failResponseFetch,
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.error).toContain('Token invalid');

    const networkErrFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;

    const errRes = await uploadImageViaPicgo({
      dataUrl: TINY_PNG_DATA_URL,
      filename: 'shot.png',
      fetchImpl: networkErrFetch,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.error).toContain('无法连接 PicGo-Server');
  });

  it('tests PicGo-Server connectivity across heartbeat, 404 fallback, and offline failure', async () => {
    const okFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true, result: 'alive' }), {
          status: 200,
        })
    ) as unknown as typeof fetch;
    const ok = await testPicgoServer('127.0.0.1:36677', okFetch);
    expect(ok.reachable).toBe(true);
    expect(ok.message).toContain('正常');

    const fallbackFetch = vi.fn(
      async () => new Response('Not Found', { status: 404 })
    ) as unknown as typeof fetch;
    const fallback = await testPicgoServer('http://127.0.0.1:36677/upload', fallbackFetch);
    expect(fallback.reachable).toBe(true);
    expect(fallback.message).toContain('127.0.0.1:36677');

    const downFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const down = await testPicgoServer('http://127.0.0.1:36677/upload', downFetch);
    expect(down.reachable).toBe(false);
    expect(down.message).toContain('无法连接');
  });

  it('resolves remote HTTPS image calls for Typst, skips ignored code/comments, and reuses cache', async () => {
    const pngBytes = Buffer.from(TINY_PNG_BASE64, 'base64');
    const fetchMock = vi.fn(
      async () =>
        new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        })
    ) as unknown as typeof fetch;

    const typstSrc = [
      '= Demo',
      '#image("https://cdn.example.com/a.png", width: 80%)',
      '#figure(image("https://cdn.example.com/a.png"), caption: [Test])',
      '// #image("https://cdn.example.com/commented.png")',
      '```typst',
      '#image("https://cdn.example.com/in-code.png")',
      '```',
    ].join('\n');

    const firstOut = await resolveRemoteImagesForTypst(
      typstSrc,
      tempVault,
      fetchMock
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(firstOut).not.toContain('https://cdn.example.com/a.png');
    expect(firstOut).toContain('/.snote-cache/remote-images/');
    expect(firstOut).toContain('https://cdn.example.com/commented.png');
    expect(firstOut).toContain('https://cdn.example.com/in-code.png');

    // Second pass should reuse on-disk cache without calling fetch again
    const secondOut = await resolveRemoteImagesForTypst(
      typstSrc,
      tempVault,
      fetchMock
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(secondOut).toBe(firstOut);
  });
});
