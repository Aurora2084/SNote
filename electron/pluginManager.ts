import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CatalogPluginEntry,
  InstalledPluginInfo,
  LocalServicePreset,
  PluginListResponse,
  PluginManifest,
} from '../shared/types';
import { extractZipBuffer } from '../shared/zip';
import type { ServiceManager } from './serviceManager';

export function pluginToServicePreset(
  manifest: PluginManifest,
  installPath: string
): LocalServicePreset {
  return {
    id: `plugin:${manifest.id}`,
    name: manifest.name,
    url: manifest.defaultUrl,
    command: manifest.startCommand.replace(/\$\{pluginDir\}/gi, installPath),
    cwd: installPath,
    kind: manifest.kind,
    description: manifest.description,
  };
}

export class PluginManager {
  constructor(
    private readonly pluginsDir: string,
    private readonly catalogDir: string,
    private readonly serviceManager: ServiceManager
  ) {}

  getPluginsDir(): string {
    return this.pluginsDir;
  }

  getCatalogDir(): string {
    return this.catalogDir;
  }

  async readCatalog(): Promise<CatalogPluginEntry[]> {
    const catalogPath = path.join(this.catalogDir, 'catalog.json');
    try {
      const raw = await fs.readFile(catalogPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as CatalogPluginEntry[]) : [];
    } catch {
      return [];
    }
  }

  async listInstalledManifests(): Promise<
    Array<{ manifest: PluginManifest; installPath: string }>
  > {
    try {
      await fs.mkdir(this.pluginsDir, { recursive: true });
      const entries = await fs.readdir(this.pluginsDir, { withFileTypes: true });
      const results: Array<{ manifest: PluginManifest; installPath: string }> = [];

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const installPath = path.join(this.pluginsDir, entry.name);
        const manifestPath = path.join(installPath, 'snote-plugin.json');
        try {
          const raw = await fs.readFile(manifestPath, 'utf-8');
          const manifest = JSON.parse(raw) as PluginManifest;
          if (manifest?.id && manifest?.name) {
            results.push({ manifest, installPath });
          }
        } catch {
          // ignore malformed plugin dir
        }
      }

      results.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'zh-CN'));
      return results;
    } catch {
      return [];
    }
  }

  async listPlugins(disabledPluginIds: string[]): Promise<PluginListResponse> {
    const disabledSet = new Set(disabledPluginIds);
    const [catalog, installedRaw] = await Promise.all([
      this.readCatalog(),
      this.listInstalledManifests(),
    ]);

    const installed: InstalledPluginInfo[] = await Promise.all(
      installedRaw.map(async ({ manifest, installPath }) => {
        const status = await this.serviceManager.getStatus(
          `plugin:${manifest.id}`,
          manifest.defaultUrl
        );
        return {
          manifest,
          installPath,
          enabled: !disabledSet.has(manifest.id),
          running: status.runningBySnote,
          reachable: status.reachable,
        };
      })
    );

    return {
      installed,
      catalog,
      pluginsDir: this.pluginsDir,
    };
  }

  async installFromCatalog(
    pluginId: string,
    disabledPluginIds: string[]
  ): Promise<InstalledPluginInfo> {
    const catalog = await this.readCatalog();
    const entry = catalog.find((c) => c.id === pluginId);
    if (!entry) {
      throw new Error(`扩展市场中未找到插件：${pluginId}`);
    }

    const pkgPath = path.resolve(this.catalogDir, entry.packageFile);
    const catalogAbs = path.resolve(this.catalogDir);
    if (!pkgPath.startsWith(catalogAbs)) {
      throw new Error(`Unsafe plugin package path: ${entry.packageFile}`);
    }

    const zipBuf = await fs.readFile(pkgPath);
    if (entry.sha256) {
      const actualSha = createHash('sha256').update(zipBuf).digest('hex');
      if (actualSha.toLowerCase() !== entry.sha256.toLowerCase()) {
        throw new Error(`插件校验失败 (SHA-256 mismatch): ${pluginId}`);
      }
    }

    return this.installZipBuffer(zipBuf, disabledPluginIds);
  }

  async installFromPath(
    sourcePath: string,
    disabledPluginIds: string[]
  ): Promise<InstalledPluginInfo> {
    const abs = path.resolve(sourcePath);
    const stat = await fs.stat(abs);
    if (stat.isDirectory()) {
      const manifestRaw = await fs.readFile(
        path.join(abs, 'snote-plugin.json'),
        'utf-8'
      );
      const manifest = JSON.parse(manifestRaw) as PluginManifest;
      if (!manifest?.id) {
        throw new Error('插件目录缺少有效的 snote-plugin.json');
      }
      const destDir = path.join(this.pluginsDir, manifest.id);
      await fs.rm(destDir, { recursive: true, force: true });
      await fs.mkdir(destDir, { recursive: true });
      await fs.cp(abs, destDir, { recursive: true });
      return {
        manifest,
        installPath: destDir,
        enabled: !disabledPluginIds.includes(manifest.id),
        running: false,
        reachable: false,
      };
    }

    const buf = await fs.readFile(abs);
    return this.installZipBuffer(buf, disabledPluginIds);
  }

  private async installZipBuffer(
    zipBuf: Buffer,
    disabledPluginIds: string[]
  ): Promise<InstalledPluginInfo> {
    const stageDir = path.join(
      this.pluginsDir,
      `.staging-${process.pid}-${Date.now()}`
    );
    try {
      await extractZipBuffer(zipBuf, stageDir);
      const manifestRaw = await fs.readFile(
        path.join(stageDir, 'snote-plugin.json'),
        'utf-8'
      );
      const manifest = JSON.parse(manifestRaw) as PluginManifest;
      if (!manifest?.id || !/^[\w.-]+$/.test(manifest.id)) {
        throw new Error('无效的插件包：缺少合法 snote-plugin.json 或 id');
      }

      const targetDir = path.join(this.pluginsDir, manifest.id);
      await this.serviceManager.stopService(`plugin:${manifest.id}`);
      await fs.rm(targetDir, { recursive: true, force: true });
      await fs.rename(stageDir, targetDir);

      return {
        manifest,
        installPath: targetDir,
        enabled: !disabledPluginIds.includes(manifest.id),
        running: false,
        reachable: false,
      };
    } catch (err) {
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }

  async uninstallPlugin(pluginId: string): Promise<void> {
    await this.serviceManager.stopService(`plugin:${pluginId}`);
    const targetDir = path.resolve(this.pluginsDir, pluginId);
    const pluginsAbs = path.resolve(this.pluginsDir);
    if (!targetDir.startsWith(pluginsAbs) || targetDir === pluginsAbs) {
      throw new Error(`Unsafe plugin uninstall path: ${pluginId}`);
    }
    await fs.rm(targetDir, { recursive: true, force: true });
  }
}
