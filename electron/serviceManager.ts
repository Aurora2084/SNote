import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type { LocalServicePreset, LocalServiceStatus } from '../shared/types';

export interface ServiceLaunchContext {
  vaultPath: string;
  appRoot: string;
  toolsDir: string;
  pluginDir?: string;
}

interface ManagedProcessEntry {
  preset: LocalServicePreset;
  child: ChildProcess;
  logs: string[];
  detectedUrl?: string;
  lastError?: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function validateLoopbackUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol for local service: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `Only loopback addresses (127.0.0.1 / localhost) are permitted, got: ${parsed.hostname}`
    );
  }
  return parsed;
}

export function expandServicePlaceholders(
  input: string,
  ctx: ServiceLaunchContext
): string {
  return input
    .replace(/\$\{vault\}/gi, ctx.vaultPath)
    .replace(/\$\{appRoot\}/gi, ctx.appRoot)
    .replace(/\$\{tools\}/gi, ctx.toolsDir)
    .replace(/\$\{pluginDir\}/gi, ctx.pluginDir ?? ctx.toolsDir);
}

/**
 * Extracts Jupyter Lab / Notebook authenticated loopback URLs printed to stdout/stderr,
 * e.g. `http://127.0.0.1:8888/lab?token=abcd1234` or `http://localhost:8888/?token=...`.
 */
export function detectJupyterTokenUrl(logText: string): string | undefined {
  const regex =
    /https?:\/\/(?:127\.0\.0\.1|localhost):\d+(?:\/[^\s"'<>]*)?\?token=[A-Za-z0-9._-]+/i;
  const match = regex.exec(logText);
  return match ? match[0] : undefined;
}

export function probeLoopbackUrl(
  rawUrl: string,
  timeoutMs = 1500
): Promise<{ reachable: boolean; statusCode?: number; error?: string }> {
  let target: URL;
  try {
    target = validateLoopbackUrl(rawUrl);
  } catch (err) {
    return Promise.resolve({
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return new Promise((resolve) => {
    const mod = target.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: `${target.pathname}${target.search}` || '/',
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve({ reachable: true, statusCode: res.statusCode ?? 200 });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false, error: 'Connection timed out' });
    });
    req.on('error', (err) => {
      resolve({ reachable: false, error: err.message });
    });
    req.end();
  });
}

function appendLogLines(logs: string[], chunk: string, maxLines = 80): void {
  const parts = chunk.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (parts.length === 0) return;
  logs.push(...parts);
  if (logs.length > maxLines) {
    logs.splice(0, logs.length - maxLines);
  }
}

export class ServiceManager {
  private managed = new Map<string, ManagedProcessEntry>();

  private killPidTreeSync(pid: number): void {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        // ignore if already exited
      }
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // ignore
        }
      }
    }
  }

  private async reclaimStaleLoopbackPort(rawUrl: string): Promise<void> {
    let target: URL;
    try {
      target = validateLoopbackUrl(rawUrl);
    } catch {
      return;
    }
    const port = Number(target.port);
    if (!port || Number.isNaN(port)) return;

    // 1. Try graceful POST /api/shutdown first
    await new Promise<void>((resolve) => {
      const mod = target.protocol === 'https:' ? https : http;
      const req = mod.request(
        {
          hostname: target.hostname,
          port,
          path: '/api/shutdown',
          method: 'POST',
          timeout: 1000,
          headers: { 'Content-Type': 'application/json', 'Content-Length': 2 },
        },
        (res) => {
          res.resume();
          resolve();
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve();
      });
      req.on('error', () => resolve());
      req.write('{}');
      req.end();
    });

    if (process.platform === 'win32') {
      try {
        const netstatOut = execFileSync('netstat', ['-ano', '-p', 'TCP'], {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        });
        const pids = new Set<number>();
        const suffix = `:${port}`;
        for (const line of netstatOut.split(/\r?\n/)) {
          const parts = line.trim().split(/\s+/);
          if (
            parts.length >= 5 &&
            (parts[1] === `127.0.0.1${suffix}` || parts[1] === `[::1]${suffix}`) &&
            parts[3].toUpperCase() === 'LISTENING'
          ) {
            const pid = Number(parts[4]);
            if (pid > 0 && pid !== process.pid) {
              pids.add(pid);
            }
          }
        }
        for (const pid of pids) {
          this.killPidTreeSync(pid);
        }
        if (pids.size > 0) {
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        // ignore if netstat unavailable
      }
    }
  }
  private killPidTree(pid: number): Promise<void> {
    return new Promise((resolve) => {
      if (process.platform === 'win32') {
        execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => resolve());
      } else {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          try {
            process.kill(pid, 'SIGKILL');
          } catch {
            // ignore
          }
        }
        resolve();
      }
    });
  }

  async getStatus(
    id: string,
    overrideUrl?: string
  ): Promise<LocalServiceStatus> {
    const entry = this.managed.get(id);
    const url = overrideUrl?.trim() || entry?.detectedUrl || entry?.preset.url || '';
    const probe = url
      ? await probeLoopbackUrl(url)
      : { reachable: false, error: 'No service URL configured' };

    return {
      id,
      reachable: probe.reachable,
      runningBySnote: Boolean(entry && entry.child.exitCode === null),
      pid: entry?.child.pid,
      url,
      detectedUrl: entry?.detectedUrl,
      statusCode: probe.statusCode,
      error: probe.reachable ? undefined : entry?.lastError ?? probe.error,
      logs: entry ? [...entry.logs] : [],
    };
  }

  async startService(
    preset: LocalServicePreset,
    ctx: ServiceLaunchContext
  ): Promise<LocalServiceStatus> {
    validateLoopbackUrl(preset.url);

    const existing = this.managed.get(preset.id);
    if (existing && existing.child.exitCode === null) {
      return this.getStatus(preset.id, existing.detectedUrl || preset.url);
    }

    if (preset.id.startsWith('plugin:') && preset.kind !== 'jupyter') {
      const preProbe = await probeLoopbackUrl(preset.url, 600);
      if (preProbe.reachable) {
        await this.reclaimStaleLoopbackPort(preset.url);
      }
    }

    const commandLine = expandServicePlaceholders(preset.command.trim(), ctx);
    if (!commandLine) {
      throw new Error('启动命令为空，无法唤起服务');
    }

    const cwd = preset.cwd?.trim()
      ? expandServicePlaceholders(preset.cwd.trim(), ctx)
      : ctx.vaultPath || ctx.appRoot;

    const logs: string[] = [`$ ${commandLine}`];
    const child = spawn(commandLine, {
      cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });

    const entry: ManagedProcessEntry = {
      preset: { ...preset },
      child,
      logs,
    };
    this.managed.set(preset.id, entry);

    const onOutput = (buf: Buffer | string) => {
      const text = typeof buf === 'string' ? buf : buf.toString('utf-8');
      appendLogLines(entry.logs, text);
      if (preset.kind === 'jupyter' && !entry.detectedUrl) {
        const tokenUrl = detectJupyterTokenUrl(text);
        if (tokenUrl) {
          entry.detectedUrl = tokenUrl;
        }
      }
    };

    child.stdout?.on('data', onOutput);
    child.stderr?.on('data', onOutput);
    child.on('error', (err) => {
      entry.lastError = err.message;
      appendLogLines(entry.logs, `[error] ${err.message}`);
    });
    child.on('exit', (code) => {
      appendLogLines(entry.logs, `[exit] process exited with code ${code ?? 'null'}`);
      if (this.managed.get(preset.id) === entry) {
        this.managed.delete(preset.id);
      }
    });

    // Wait up to 8s for loopback port + optional Jupyter token URL
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break;
      const targetUrl = entry.detectedUrl || preset.url;
      const probe = await probeLoopbackUrl(targetUrl, 800);
      if (probe.reachable) {
        if (preset.kind !== 'jupyter' || entry.detectedUrl) {
          break;
        }
        // Give Jupyter an extra short moment to emit its tokenized URL
        await new Promise((r) => setTimeout(r, 350));
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    return this.getStatus(preset.id, entry.detectedUrl || preset.url);
  }

  async stopService(id: string): Promise<LocalServiceStatus> {
    const entry = this.managed.get(id);
    if (entry && entry.child.pid) {
      await this.killPidTree(entry.child.pid);
    }
    this.managed.delete(id);
    return {
      id,
      reachable: false,
      runningBySnote: false,
      url: entry?.preset.url ?? '',
      logs: entry ? [...entry.logs, '[stopped] 已停止本地服务'] : [],
    };
  }

  disposeAllSync(): void {
    const entries = Array.from(this.managed.entries());
    this.managed.clear();
    for (const [, entry] of entries) {
      if (entry.child.pid) {
        this.killPidTreeSync(entry.child.pid);
      }
    }
  }
  async disposeAll(): Promise<void> {
    const entries = Array.from(this.managed.entries());
    this.managed.clear();
    await Promise.all(
      entries.map(([, entry]) =>
        entry.child.pid ? this.killPidTree(entry.child.pid) : Promise.resolve()
      )
    );
  }

  async saveCapturedAsset(
    vaultPath: string,
    filename: string,
    pngBase64: string
  ): Promise<{ relPath: string }> {
    if (!vaultPath) {
      throw new Error('No vault is open for saving captured images');
    }
    const cleanName = path
      .basename(filename.trim() || `capture-${Date.now()}.png`)
      .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_');
    const finalName = cleanName.toLowerCase().endsWith('.png')
      ? cleanName
      : `${cleanName}.png`;

    const assetsDir = path.join(path.resolve(vaultPath), 'Assets');
    await fs.mkdir(assetsDir, { recursive: true });
    const absTarget = path.resolve(assetsDir, finalName);
    const relCheck = path.relative(path.resolve(vaultPath), absTarget);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error('Unsafe capture asset path');
    }

    const rawBase64 = pngBase64.replace(/^data:image\/\w+;base64,/, '');
    await fs.writeFile(absTarget, Buffer.from(rawBase64, 'base64'));
    return { relPath: `Assets/${finalName}` };
  }
}
