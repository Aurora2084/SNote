import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  SaveImageLocalResult,
  TestPicgoResult,
  UploadImagePicgoResult,
} from '../shared/types';
import { findIgnoredRanges, normalizeRelPath } from '../shared/wikilink';

export const DEFAULT_PICGO_SERVER_URL = 'http://127.0.0.1:36677/upload';

const MAX_REMOTE_IMAGE_BYTES = 25 * 1024 * 1024;
const KNOWN_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;

const MIME_TO_EXT: Record<string, string> = {
  png: '.png',
  jpeg: '.jpg',
  jpg: '.jpg',
  webp: '.webp',
  gif: '.gif',
  bmp: '.bmp',
  'svg+xml': '.svg',
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Build a local-time timestamped default image filename such as `paste-20261215-140127.png`.
 */
export function buildDefaultImageName(ext = 'png', now = new Date()): string {
  const cleanExt = ext.replace(/^\./, '').trim() || 'png';
  const y = now.getFullYear();
  const m = pad2(now.getMonth() + 1);
  const d = pad2(now.getDate());
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  return `paste-${y}${m}${d}-${hh}${mm}${ss}.${cleanExt}`;
}

/**
 * Normalize a PicGo-Server URL, ensuring http/https protocol and `/upload` default path.
 */
export function normalizePicgoUploadUrl(rawUrl?: string): string {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    return DEFAULT_PICGO_SERVER_URL;
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(`无效的 PicGo-Server 地址：${trimmed}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`PicGo-Server 仅支持 HTTP/HTTPS 协议：${parsed.protocol}`);
  }

  if (parsed.pathname === '' || parsed.pathname === '/') {
    parsed.pathname = '/upload';
  }

  return parsed.toString();
}

/**
 * Decode a data URL (or raw base64 payload) into a binary Buffer and file extension.
 */
export function parseImageDataUrl(dataUrl: string): {
  buffer: Buffer;
  ext: string;
  mimeType: string;
} {
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/([a-zA-Z0-9.+-]+));base64,(.+)$/i.exec(trimmed);
  let buffer: Buffer;
  let ext = '.png';
  let mimeType = 'image/png';

  if (match) {
    mimeType = match[1].toLowerCase();
    const subtype = match[2].toLowerCase();
    ext = MIME_TO_EXT[subtype] ?? '.png';
    buffer = Buffer.from(match[3], 'base64');
  } else {
    const stripped = trimmed.replace(/^data:[^;]+;base64,/i, '');
    buffer = Buffer.from(stripped, 'base64');
  }

  if (buffer.length === 0) {
    throw new Error('图片数据为空');
  }

  return { buffer, ext, mimeType };
}

/**
 * Sanitize a vault-relative image directory path, rejecting traversal outside the vault.
 */
export function sanitizeRelativeSubdir(rawDir?: string): string {
  const norm = (rawDir ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .trim();

  if (!norm) {
    return 'Assets';
  }

  const segments = norm.split('/').filter((seg) => seg && seg !== '.');
  if (segments.some((seg) => seg === '..')) {
    throw new Error(`非法的本地图片保存目录：${rawDir}`);
  }

  return segments.length > 0 ? segments.join('/') : 'Assets';
}

/**
 * Sanitize an image filename and guarantee it carries a valid image extension.
 */
export function sanitizeImageFilename(rawName: string, fallbackExt: string): string {
  const normFallbackExt = fallbackExt.startsWith('.')
    ? fallbackExt
    : `.${fallbackExt || 'png'}`;

  const base = path.basename((rawName ?? '').trim());
  const cleaned = base
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
    .replace(/^\.+/, '');

  if (!cleaned) {
    return buildDefaultImageName(normFallbackExt.slice(1));
  }

  return KNOWN_IMAGE_EXT_RE.test(cleaned)
    ? cleaned
    : `${cleaned}${normFallbackExt}`;
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Save a pasted image into the open vault under `targetDir` (default `Assets`), avoiding overwrites.
 */
export async function saveImageToVault(
  vaultPath: string,
  params: { dataUrl: string; filename: string; targetDir?: string }
): Promise<SaveImageLocalResult> {
  if (!vaultPath || !vaultPath.trim()) {
    throw new Error('请先打开一个笔记库 (Vault) 再保存本地图片');
  }

  const { buffer, ext } = parseImageDataUrl(params.dataUrl);
  const subdir = sanitizeRelativeSubdir(params.targetDir);
  const cleanFilename = sanitizeImageFilename(params.filename, ext);

  const root = path.resolve(vaultPath);
  const targetFolder = path.resolve(root, subdir);
  const folderRel = path.relative(root, targetFolder);
  if (folderRel.startsWith('..') || path.isAbsolute(folderRel)) {
    throw new Error('非法的本地图片保存目录');
  }

  await fs.mkdir(targetFolder, { recursive: true });

  const parsedName = path.parse(cleanFilename);
  let candidateName = cleanFilename;
  let absTarget = path.resolve(targetFolder, candidateName);
  let suffix = 1;
  while (await fileExists(absTarget)) {
    candidateName = `${parsedName.name}-${suffix}${parsedName.ext}`;
    absTarget = path.resolve(targetFolder, candidateName);
    suffix++;
  }

  const fileRel = path.relative(root, absTarget);
  if (fileRel.startsWith('..') || path.isAbsolute(fileRel)) {
    throw new Error('非法的图片保存路径');
  }

  await fs.writeFile(absTarget, buffer);

  return {
    relPath: normalizeRelPath(fileRel),
    absPath: absTarget,
  };
}

function remoteUrlHash(url: string): string {
  return crypto.createHash('sha256').update(url).digest('hex').slice(0, 24);
}

function inferExtFromUrlOrContentType(
  url: string,
  contentType?: string | null
): string {
  if (contentType) {
    const ctMatch = /^image\/([a-zA-Z0-9.+-]+)/i.exec(contentType.trim());
    if (ctMatch) {
      const mapped = MIME_TO_EXT[ctMatch[1].toLowerCase()];
      if (mapped) return mapped;
    }
  }
  try {
    const pathname = new URL(url).pathname;
    const extMatch = KNOWN_IMAGE_EXT_RE.exec(pathname);
    if (extMatch) {
      return `.${extMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : extMatch[1].toLowerCase()}`;
    }
  } catch {
    // ignore URL parsing error
  }
  return '.png';
}

/**
 * Cache a remote image buffer inside `<vaultPath>/.snote-cache/remote-images/` for Typst compilation.
 */
export async function cacheRemoteImageInVault(
  vaultPath: string,
  url: string,
  buffer: Buffer,
  extHint?: string
): Promise<string> {
  const hash = remoteUrlHash(url);
  const ext = extHint && KNOWN_IMAGE_EXT_RE.test(`a${extHint.startsWith('.') ? extHint : `.${extHint}`}`)
    ? extHint.startsWith('.')
      ? extHint.toLowerCase()
      : `.${extHint.toLowerCase()}`
    : inferExtFromUrlOrContentType(url);

  const relPath = `.snote-cache/remote-images/${hash}${ext}`;
  const absPath = path.resolve(vaultPath, relPath);
  await fs.mkdir(path.dirname(absPath), { recursive: true });
  await fs.writeFile(absPath, buffer);
  return relPath;
}

/**
 * Upload a clipboard image via PicGo-Server (`POST /upload` with `{ list: [tempFilePath] }`).
 */
export async function uploadImageViaPicgo(params: {
  dataUrl: string;
  filename: string;
  serverUrl?: string;
  vaultPath?: string;
  tempBaseDir?: string;
  fetchImpl?: typeof fetch;
}): Promise<UploadImagePicgoResult> {
  let uploadUrl: string;
  let buffer: Buffer;
  let ext: string;
  try {
    uploadUrl = normalizePicgoUploadUrl(params.serverUrl);
    ({ buffer, ext } = parseImageDataUrl(params.dataUrl));
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const cleanFilename = sanitizeImageFilename(params.filename, ext);
  const tempRoot = params.tempBaseDir || os.tmpdir();
  const tempDir = path.join(
    tempRoot,
    `snote-picgo-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const tempFilePath = path.join(tempDir, cleanFilename);
  const fetchFn = params.fetchImpl ?? fetch;

  try {
    await fs.mkdir(tempDir, { recursive: true });
    await fs.writeFile(tempFilePath, buffer);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    let response: Response;
    try {
      response = await fetchFn(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ list: [tempFilePath] }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    let payload: { success?: boolean; result?: unknown; message?: string } | null = null;
    try {
      payload = (await response.json()) as {
        success?: boolean;
        result?: unknown;
        message?: string;
      };
    } catch {
      payload = null;
    }

    if (
      !response.ok ||
      !payload?.success ||
      !Array.isArray(payload.result) ||
      typeof payload.result[0] !== 'string' ||
      !payload.result[0].trim()
    ) {
      return {
        ok: false,
        error:
          payload?.message ||
          `PicGo 上传失败（HTTP ${response.status}），请检查 PicGo 图床配置`,
      };
    }

    const remoteUrl = payload.result[0].trim();
    let cachedRelPath: string | undefined;
    if (params.vaultPath && params.vaultPath.trim()) {
      cachedRelPath = await cacheRemoteImageInVault(
        params.vaultPath,
        remoteUrl,
        buffer,
        ext
      ).catch(() => undefined);
    }

    return {
      ok: true,
      url: remoteUrl,
      cachedRelPath,
    };
  } catch {
    let hostLabel = uploadUrl;
    try {
      hostLabel = new URL(uploadUrl).host;
    } catch {
      // keep uploadUrl
    }
    return {
      ok: false,
      error: `无法连接 PicGo-Server (${hostLabel})，请确认 PicGo 已启动并开启 Server`,
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Test connectivity to a running PicGo-Server instance.
 */
export async function testPicgoServer(
  serverUrl?: string,
  fetchImpl?: typeof fetch
): Promise<TestPicgoResult> {
  let uploadUrl: string;
  try {
    uploadUrl = normalizePicgoUploadUrl(serverUrl);
  } catch (err) {
    return {
      reachable: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }

  const parsed = new URL(uploadUrl);
  const heartbeatUrl = new URL('/heartbeat', parsed).toString();
  const fetchFn = fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetchFn(heartbeatUrl, {
      method: 'POST',
      signal: controller.signal,
    });
    if (response.ok) {
      const data = (await response.json().catch(() => null)) as {
        success?: boolean;
      } | null;
      if (data?.success === true) {
        return {
          reachable: true,
          message: 'PicGo-Server 连接正常',
        };
      }
    }
    return {
      reachable: true,
      message: `已连接到 PicGo-Server (${parsed.host})`,
    };
  } catch {
    return {
      reachable: false,
      message: `无法连接 ${parsed.host}，请确认 PicGo 已启动并开启 PicGo-Server`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function findExistingCachedImage(
  vaultPath: string,
  url: string
): Promise<string | null> {
  const hash = remoteUrlHash(url);
  const cacheDir = path.resolve(vaultPath, '.snote-cache/remote-images');
  try {
    const entries = await fs.readdir(cacheDir);
    const match = entries.find((name) => name.startsWith(`${hash}.`));
    if (match) {
      return `.snote-cache/remote-images/${match}`;
    }
  } catch {
    // directory may not exist yet
  }
  return null;
}

/**
 * Replace remote `image("https://...")` references outside comments/code/math
 * with cached vault-relative paths so Typst can compile previews and PDFs offline.
 */
export async function resolveRemoteImagesForTypst(
  content: string,
  vaultPath: string,
  fetchImpl?: typeof fetch
): Promise<string> {
  if (!vaultPath || !vaultPath.trim()) return content;

  const ignored = findIgnoredRanges(content);
  const imageRe = /(?<![A-Za-z0-9_])image\s*\(\s*"(https?:\/\/[^"\r\n]+)"/g;

  interface UrlMatch {
    urlStart: number;
    urlEnd: number;
    url: string;
  }

  const matches: UrlMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = imageRe.exec(content)) !== null) {
    const matchStart = m.index;
    const isIgnored = ignored.some(
      ([s, e]) => matchStart >= s && matchStart < e
    );
    if (isIgnored) continue;

    const url = m[1];
    const urlOffset = m[0].lastIndexOf(url);
    const urlStart = matchStart + urlOffset;
    const urlEnd = urlStart + url.length;
    matches.push({ urlStart, urlEnd, url });
  }

  if (matches.length === 0) return content;

  const uniqueUrls = Array.from(new Set(matches.map((item) => item.url)));
  const resolvedMap = new Map<string, string>();
  const fetchFn = fetchImpl ?? fetch;

  await Promise.all(
    uniqueUrls.map(async (url) => {
      const cached = await findExistingCachedImage(vaultPath, url);
      if (cached) {
        resolvedMap.set(url, cached);
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetchFn(url, { signal: controller.signal });
        if (!res.ok) return;
        const arrBuf = await res.arrayBuffer();
        if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_REMOTE_IMAGE_BYTES) {
          return;
        }
        const ext = inferExtFromUrlOrContentType(
          url,
          res.headers.get('content-type')
        );
        const rel = await cacheRemoteImageInVault(
          vaultPath,
          url,
          Buffer.from(arrBuf),
          ext
        );
        resolvedMap.set(url, rel);
      } catch {
        // leave unresolved URL untouched on network failure
      } finally {
        clearTimeout(timer);
      }
    })
  );

  if (resolvedMap.size === 0) return content;

  let result = content;
  for (let i = matches.length - 1; i >= 0; i--) {
    const item = matches[i];
    const cachedRel = resolvedMap.get(item.url);
    if (!cachedRel) continue;
    result =
      result.slice(0, item.urlStart) +
      `/${cachedRel}` +
      result.slice(item.urlEnd);
  }

  return result;
}
