import React, { useMemo, useState } from 'react';
import {
  Blocks,
  Download,
  FolderOpen,
  Play,
  Power,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  CatalogPluginEntry,
  InstalledPluginInfo,
  PluginListResponse,
} from '../../shared/types';

interface PluginManagerPaneProps {
  pluginList: PluginListResponse | null;
  busyPluginId: string | null;
  onRefresh: () => void;
  onInstallFromCatalog: (pluginId: string) => void;
  onInstallFromDisk: () => void;
  onToggleEnabled: (pluginId: string, nextEnabled: boolean) => void;
  onUninstall: (pluginId: string) => void;
  onLaunchPlugin: (plugin: InstalledPluginInfo) => void;
}

export const PluginManagerPane: React.FC<PluginManagerPaneProps> = ({
  pluginList,
  busyPluginId,
  onRefresh,
  onInstallFromCatalog,
  onInstallFromDisk,
  onToggleEnabled,
  onUninstall,
  onLaunchPlugin,
}) => {
  const [filter, setFilter] = useState('');

  const { installed, available } = useMemo(() => {
    const inst = pluginList?.installed ?? [];
    const cat = pluginList?.catalog ?? [];
    const instIds = new Set(inst.map((p) => p.manifest.id));
    const q = filter.trim().toLowerCase();

    const matchesQuery = (
      id: string,
      name: string,
      desc: string,
      exts: string[]
    ) => {
      if (!q) return true;
      return (
        id.toLowerCase().includes(q) ||
        name.toLowerCase().includes(q) ||
        desc.toLowerCase().includes(q) ||
        exts.some((e) => e.toLowerCase().includes(q))
      );
    };

    return {
      installed: inst.filter((p) =>
        matchesQuery(
          p.manifest.id,
          p.manifest.name,
          p.manifest.description,
          p.manifest.fileAssociations
        )
      ),
      available: cat.filter(
        (c) =>
          !instIds.has(c.id) &&
          matchesQuery(c.id, c.name, c.description, c.fileAssociations)
      ),
    };
  }, [pluginList, filter]);

  const formatKb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

  return (
    <div className="plugin-pane">
      <div className="plugin-pane-top">
        <div className="plugin-search-box">
          <Search size={12} style={{ opacity: 0.55, flexShrink: 0 }} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="搜索扩展（如 CIF / Jupyter）…"
          />
        </div>
        <div className="plugin-top-actions">
          <button
            className="pill-btn"
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={onInstallFromDisk}
            title="从本地 .snote-plugin.zip 安装插件"
          >
            <FolderOpen size={12} />
            从本地包安装 (.zip)
          </button>
          <button
            className="icon-btn icon-btn-sm"
            onClick={onRefresh}
            title="刷新扩展列表"
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="plugin-pane-scroll">
        <div className="explorer-section-header">
          <span>INSTALLED / 已安装</span>
          <span>{installed.length}</span>
        </div>

        {installed.length === 0 ? (
          <div className="plugin-empty-hint">
            尚未安装扩展。可从下方扩展市场安装，或点击上方导入本地{' '}
            <code>.snote-plugin.zip</code>。
          </div>
        ) : (
          <div className="plugin-list">
            {installed.map((item: InstalledPluginInfo) => {
              const { manifest } = item;
              const isBusy = busyPluginId === manifest.id;
              return (
                <div
                  key={manifest.id}
                  className={`plugin-card ${item.enabled ? '' : 'disabled'}`}
                >
                  <div className="plugin-card-head">
                    <div className="plugin-card-title-row">
                      <Blocks
                        size={14}
                        style={{
                          flexShrink: 0,
                          color: item.enabled
                            ? 'var(--accent)'
                            : 'var(--text-muted)',
                        }}
                      />
                      <span className="plugin-card-name">{manifest.name}</span>
                      <span className="plugin-ver">v{manifest.version}</span>
                    </div>
                    <span
                      className={`plugin-state-pill ${
                        item.running || item.reachable
                          ? 'running'
                          : item.enabled
                            ? 'enabled'
                            : 'disabled'
                      }`}
                    >
                      {item.running || item.reachable
                        ? '运行中'
                        : item.enabled
                          ? '已启用'
                          : '已禁用'}
                    </span>
                  </div>

                  <div className="plugin-card-desc">{manifest.description}</div>

                  <div className="plugin-card-meta">
                    <span>{manifest.publisher}</span>
                    {manifest.fileAssociations.length > 0 && (
                      <span className="plugin-exts">
                        {manifest.fileAssociations.join(' ')}
                      </span>
                    )}
                  </div>

                  <div className="plugin-card-actions">
                    <button
                      className="pill-btn primary"
                      disabled={!item.enabled || isBusy}
                      onClick={() => onLaunchPlugin(item)}
                      title={
                        item.enabled
                          ? '启动该插件并在分栏工作台打开'
                          : '请先启用此插件'
                      }
                    >
                      <Play size={11} />
                      {isBusy ? '处理中…' : '启动并打开'}
                    </button>
                    <button
                      className="pill-btn"
                      disabled={isBusy}
                      onClick={() => onToggleEnabled(manifest.id, !item.enabled)}
                    >
                      <Power size={11} />
                      {item.enabled ? '禁用' : '启用'}
                    </button>
                    <button
                      className="icon-btn icon-btn-sm"
                      disabled={isBusy}
                      onClick={() => onUninstall(manifest.id)}
                      title="卸载插件"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="explorer-section-header" style={{ marginTop: 10 }}>
          <span>MARKETPLACE / 可安装扩展</span>
          <span>{available.length}</span>
        </div>

        {available.length === 0 ? (
          <div className="plugin-empty-hint">
            {pluginList?.catalog.length
              ? '扩展市场插件均已安装或无匹配结果。'
              : '未检测到 extensions/catalog.json（可运行 npm run build:plugins 生成）。'}
          </div>
        ) : (
          <div className="plugin-list">
            {available.map((entry: CatalogPluginEntry) => {
              const isBusy = busyPluginId === entry.id;
              return (
                <div key={entry.id} className="plugin-card">
                  <div className="plugin-card-head">
                    <div className="plugin-card-title-row">
                      <Blocks
                        size={14}
                        style={{ flexShrink: 0, color: 'var(--accent-text)' }}
                      />
                      <span className="plugin-card-name">{entry.name}</span>
                      <span className="plugin-ver">v{entry.version}</span>
                    </div>
                    <span className="plugin-size">{formatKb(entry.sizeBytes)}</span>
                  </div>

                  <div className="plugin-card-desc">{entry.description}</div>

                  <div className="plugin-card-meta">
                    <span>{entry.publisher}</span>
                    {entry.fileAssociations.length > 0 && (
                      <span className="plugin-exts">
                        {entry.fileAssociations.join(' ')}
                      </span>
                    )}
                  </div>

                  <div className="plugin-card-actions">
                    <button
                      className="pill-btn primary"
                      disabled={isBusy}
                      onClick={() => onInstallFromCatalog(entry.id)}
                    >
                      <Download size={11} />
                      {isBusy ? '安装中…' : '安装'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
