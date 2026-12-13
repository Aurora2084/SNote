import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  detectJupyterTokenUrl,
  expandServicePlaceholders,
  probeLoopbackUrl,
  ServiceManager,
  validateLoopbackUrl,
} from './serviceManager';

const cleanupPaths: string[] = [];
const activeServers: http.Server[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  while (cleanupPaths.length > 0) {
    const p = cleanupPaths.pop();
    if (p) {
      await fs.rm(p, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe('ServiceManager & loopback port helpers', () => {
  it('validates loopback URLs and rejects external hosts', () => {
    expect(validateLoopbackUrl('http://127.0.0.1:8765/').hostname).toBe('127.0.0.1');
    expect(validateLoopbackUrl('http://localhost:8888/lab').port).toBe('8888');
    expect(() => validateLoopbackUrl('https://example.com:8888')).toThrow();
    expect(() => validateLoopbackUrl('file:///etc/passwd')).toThrow();
  });

  it('expands command placeholders and extracts Jupyter token URLs', () => {
    const expanded = expandServicePlaceholders(
      'python "${tools}/cif_viewer_server.py" --vault "${vault}" --root "${appRoot}"',
      {
        vaultPath: 'D:\\SNOTE\\note',
        appRoot: 'D:\\SNOTE',
        toolsDir: 'D:\\SNOTE\\tools',
      }
    );
    expect(expanded).toContain('D:\\SNOTE\\tools/cif_viewer_server.py');
    expect(expanded).toContain('D:\\SNOTE\\note');

    const logSample = [
      '[I 2026-12-14 02:00:00 ServerApp] Jupyter Server is running at:',
      '[I 2026-12-14 02:00:00 ServerApp]     http://localhost:8888/lab?token=deadbeef123456',
    ].join('\n');
    expect(detectJupyterTokenUrl(logSample)).toBe(
      'http://localhost:8888/lab?token=deadbeef123456'
    );
  });

  it('probes live loopback HTTP server and saves PNG captures safely inside vault/Assets', async () => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    });
    activeServers.push(srv);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const probe = await probeLoopbackUrl(`http://127.0.0.1:${port}/health`);
    expect(probe.reachable).toBe(true);
    expect(probe.statusCode).toBe(200);

    const vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-cap-'));
    cleanupPaths.push(vaultDir);

    const mgr = new ServiceManager();
    const tinyPngB64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const saved = await mgr.saveCapturedAsset(
      vaultDir,
      '../../evil\\crystal_test.png',
      tinyPngB64
    );
    expect(saved.relPath).toBe('Assets/crystal_test.png');
    const diskStat = await fs.stat(path.join(vaultDir, 'Assets', 'crystal_test.png'));
    expect(diskStat.size).toBeGreaterThan(20);
  });
});
