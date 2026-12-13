import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ExternalLink,
  Globe,
  Play,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { LocalServicePreset, LocalServiceStatus } from '../../shared/types';
import type { ElectronWebviewElement } from '../global';

interface ServiceViewportProps {
  presets: LocalServicePreset[];
  customPresets: LocalServicePreset[];
  initialPresetId?: string;
  initialUrlOverride?: string;
  canInsertToNote: boolean;
  onSaveCustomPresets: (next: LocalServicePreset[]) => Promise<void> | void;
  onInsertCaptureToNote: (assetRelPath: string, title: string) => void;
  onOpenPluginsPane?: () => void;
  onNotify: (text: string) => void;
}

export const ServiceViewport: React.FC<ServiceViewportProps> = ({
  presets,
  customPresets,
  initialPresetId,
  initialUrlOverride,
  canInsertToNote,
  onSaveCustomPresets,
  onInsertCaptureToNote,
  onOpenPluginsPane,
  onNotify,
}) => {
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    () => initialPresetId || presets[0]?.id || ''
  );

  const hasPresets = presets.length > 0;
  const activePreset: LocalServicePreset = useMemo(
    () =>
      presets.find((p) => p.id === selectedPresetId) ??
      presets[0] ?? {
        id: 'manual-custom',
        name: '手动端口连接',
        url: 'http://127.0.0.1:8888/lab',
        command: '',
        kind: 'custom',
        description: '尚未安装插件；可在左侧「插件」面板安装扩展，或点击 + 手动添加本地端口服务。',
      },
    [presets, selectedPresetId]
  );
  const isPluginPreset = activePreset.id.startsWith('plugin:');

  const [currentUrl, setCurrentUrl] = useState<string>(
    () => initialUrlOverride || activePreset.url
  );
  const [urlInput, setUrlInput] = useState<string>(
    () => initialUrlOverride || activePreset.url
  );
  const [status, setStatus] = useState<LocalServiceStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const [probing, setProbing] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  // Editable preset draft fields
  const [draftName, setDraftName] = useState(activePreset.name);
  const [draftUrl, setDraftUrl] = useState(activePreset.url);
  const [draftCmd, setDraftCmd] = useState(activePreset.command);
  const [draftKind, setDraftKind] = useState<LocalServicePreset['kind']>(
    activePreset.kind
  );

  const webviewRef = useRef<ElectronWebviewElement | null>(null);

  useEffect(() => {
    if (initialPresetId) {
      setSelectedPresetId(initialPresetId);
    }
  }, [initialPresetId]);

  useEffect(() => {
    setDraftName(activePreset.name);
    setDraftUrl(activePreset.url);
    setDraftCmd(activePreset.command);
    setDraftKind(activePreset.kind);
    const nextUrl = initialUrlOverride || activePreset.url;
    setCurrentUrl(nextUrl);
    setUrlInput(nextUrl);
  }, [activePreset, initialUrlOverride]);

  const refreshStatus = useCallback(
    async (targetUrl?: string) => {
      setProbing(true);
      try {
        const res = await window.snoteAPI.getLocalServiceStatus(
          activePreset.id,
          targetUrl ?? currentUrl
        );
        setStatus(res);
        if (res.detectedUrl && !initialUrlOverride && activePreset.kind === 'jupyter') {
          setCurrentUrl(res.detectedUrl);
          setUrlInput(res.detectedUrl);
        }
      } catch (err) {
        onNotify(
          `探测服务端口失败：${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setProbing(false);
      }
    },
    [activePreset.id, activePreset.kind, currentUrl, initialUrlOverride, onNotify]
  );

  useEffect(() => {
    void refreshStatus(currentUrl);
  }, [activePreset.id, currentUrl, refreshStatus]);

  const handleStartService = async () => {
    setStarting(true);
    try {
      const res = await window.snoteAPI.startLocalService(activePreset);
      setStatus(res);
      if (res.detectedUrl) {
        const target = initialUrlOverride
          ? res.detectedUrl
          : res.detectedUrl;
        setCurrentUrl(target);
        setUrlInput(target);
      }
      if (res.reachable) {
        onNotify(`已连接本地服务：${activePreset.name}`);
      } else {
        setShowLogs(true);
        onNotify(
          `服务已启动但端口暂未就绪，可展开控制台查看日志`
        );
      }
    } catch (err) {
      onNotify(
        `唤起服务失败：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setStarting(false);
    }
  };

  const handleStopService = async () => {
    const res = await window.snoteAPI.stopLocalService(activePreset.id);
    setStatus(res);
    onNotify(`已停止服务：${activePreset.name}`);
  };

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setCurrentUrl(trimmed);
    void refreshStatus(trimmed);
  };

  const handleCaptureToNote = async () => {
    const wv = webviewRef.current;
    if (!wv || typeof wv.capturePage !== 'function') {
      onNotify('请先等待本地服务页面加载完成');
      return;
    }
    setCapturing(true);
    try {
      const image = await wv.capturePage();
      const dataUrl = image.toDataURL();
      const stamp = new Date()
        .toISOString()
        .replace(/[-:T]/g, '')
        .slice(0, 14);
      const saved = await window.snoteAPI.saveServiceCapture(
        `${activePreset.kind}-${stamp}.png`,
        dataUrl
      );
      onInsertCaptureToNote(saved.relPath, activePreset.name);
      onNotify(`已截图保存至 ${saved.relPath} 并插入笔记`);
    } catch (err) {
      onNotify(
        `截图保存失败：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setCapturing(false);
    }
  };

  const handleSavePreset = async () => {
    const trimmedUrl = draftUrl.trim();
    if (!trimmedUrl) {
      onNotify('请输入本地回环地址（如 http://127.0.0.1:8888/lab）');
      return;
    }
    const updated: LocalServicePreset = {
      ...activePreset,
      name: draftName.trim() || '自定义端口服务',
      url: trimmedUrl,
      command: draftCmd.trim(),
      kind: draftKind,
    };
    const exists = customPresets.some((p) => p.id === activePreset.id);
    const nextList = exists
      ? customPresets.map((p) => (p.id === activePreset.id ? updated : p))
      : [...customPresets, updated];
    await onSaveCustomPresets(nextList);
    if (!exists) setSelectedPresetId(updated.id);
    setCurrentUrl(trimmedUrl);
    setUrlInput(trimmedUrl);
    setShowConfig(false);
    onNotify('本地服务预设已保存');
  };

  const handleAddPreset = async () => {
    const newId = `custom-${Date.now()}`;
    const newPreset: LocalServicePreset = {
      id: newId,
      name: '新本地端口服务',
      url: 'http://127.0.0.1:8501',
      command: '',
      kind: 'custom',
      description: '自定义本地科研 Web 服务',
    };
    await onSaveCustomPresets([...customPresets, newPreset]);
    setSelectedPresetId(newId);
    setShowConfig(true);
  };

  const handleDeletePreset = async () => {
    if (isPluginPreset) {
      onNotify('请在左侧「插件」面板中禁用或卸载已安装插件');
      return;
    }
    const nextList = customPresets.filter((p) => p.id !== activePreset.id);
    await onSaveCustomPresets(nextList);
    setSelectedPresetId(presets.find((p) => p.id !== activePreset.id)?.id ?? '');
    setShowConfig(false);
  };

  const isReachable = Boolean(status?.reachable);

  return (
    <div className="service-viewport">
      <div className="service-toolbar">
        <div className="service-toolbar-group">
          <span
            className={`service-dot ${isReachable ? 'online' : 'offline'}`}
            title={isReachable ? '端口已就绪' : '端口未连接'}
          />
          <select
            className="service-select"
            value={activePreset.id}
            onChange={(e) => setSelectedPresetId(e.target.value)}
            title="选择本地端口服务"
          >
            {!hasPresets && (
              <option value="manual-custom">未安装服务插件（手动连接）</option>
            )}
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => void handleAddPreset()}
            title="新增自定义端口服务"
          >
            <Plus size={14} />
          </button>
        </div>

        <form className="service-url-form" onSubmit={handleNavigateSubmit}>
          <Globe size={13} style={{ opacity: 0.6, flexShrink: 0 }} />
          <input
            className="service-url-input"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="http://127.0.0.1:8888/lab?token=..."
            title="输入本地服务 URL（支持直接粘贴 Jupyter token 链接后回车）"
          />
        </form>

        <div className="service-toolbar-group">
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => webviewRef.current?.goBack?.()}
            title="后退"
            disabled={!isReachable}
          >
            <ArrowLeft size={13} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => webviewRef.current?.goForward?.()}
            title="前进"
            disabled={!isReachable}
          >
            <ArrowRight size={13} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => {
              if (isReachable && webviewRef.current) {
                webviewRef.current.reload();
              } else {
                void refreshStatus(currentUrl);
              }
            }}
            title="刷新 / 重新探测端口"
          >
            <RefreshCw size={13} className={probing ? 'spin' : undefined} />
          </button>

          {status?.runningBySnote ? (
            <button
              className="pill-btn danger-soft"
              onClick={() => void handleStopService()}
              title="停止由 SNote 唤起的本地服务"
            >
              <Square size={12} />
              停止
            </button>
          ) : (
            <button
              className="pill-btn primary"
              onClick={() => void handleStartService()}
              disabled={starting || !activePreset.command.trim()}
              title={
                activePreset.command.trim()
                  ? '一键唤起本地服务并连接端口'
                  : '请先在设置中填写启动命令，或手动连接已运行端口'
              }
            >
              <Play size={12} />
              {starting ? '启动中…' : '唤起服务'}
            </button>
          )}

          {isReachable && (
            <button
              className="pill-btn"
              onClick={() => void handleCaptureToNote()}
              disabled={capturing || !canInsertToNote}
              title={
                canInsertToNote
                  ? '截取当前视图保存至 Assets 并插入 Typst 笔记'
                  : '请先打开一篇 Typst 笔记再插入截图'
              }
            >
              <Camera size={12} />
              {capturing ? '保存中…' : '截图入笔记'}
            </button>
          )}

          <button
            className={`icon-btn icon-btn-sm ${showLogs ? 'active' : ''}`}
            onClick={() => setShowLogs((v) => !v)}
            title="服务控制台输出日志"
          >
            <Terminal size={13} />
          </button>
          <button
            className={`icon-btn icon-btn-sm ${showConfig ? 'active' : ''}`}
            onClick={() => setShowConfig((v) => !v)}
            title="配置服务地址与启动命令"
          >
            <Settings2 size={13} />
          </button>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => void window.snoteAPI.openExternal(currentUrl)}
            title="在系统浏览器中打开"
          >
            <ExternalLink size={13} />
          </button>
        </div>
      </div>

      {showConfig && (
        <div className="service-drawer">
          <div className="service-drawer-grid">
            <label>
              <span>服务名称</span>
              <input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
              />
            </label>
            <label>
              <span>类型</span>
              <select
                value={draftKind}
                onChange={(e) =>
                  setDraftKind(e.target.value as LocalServicePreset['kind'])
                }
              >
                <option value="cif">CIF → HTML 晶体查看器</option>
                <option value="jupyter">Jupyter Lab / Notebook</option>
                <option value="custom">自定义本地端口前端</option>
              </select>
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>回环地址 URL（仅限 127.0.0.1 / localhost）</span>
              <input
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
              />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>本地启动命令（支持 ${'{vault}'}、${'{tools}'}、${'{appRoot}'} 占位符）</span>
              <input
                value={draftCmd}
                onChange={(e) => setDraftCmd(e.target.value)}
                placeholder='例如：jupyter lab --no-browser --port=8888 --notebook-dir="${vault}"'
              />
            </label>
          </div>
          <div className="service-drawer-actions">
            {!isPluginPreset && customPresets.some((p) => p.id === activePreset.id) && (
              <button
                className="pill-btn danger-soft"
                onClick={() => void handleDeletePreset()}
              >
                <Trash2 size={12} />
                删除预设
              </button>
            )}
            <div style={{ flex: 1 }} />
            <button className="pill-btn" onClick={() => setShowConfig(false)}>
              取消
            </button>
            <button
              className="pill-btn primary"
              onClick={() => void handleSavePreset()}
            >
              保存配置
            </button>
          </div>
        </div>
      )}

      <div className="service-body">
        {isReachable ? (
          <webview
            ref={webviewRef}
            className="service-webview"
            src={currentUrl}
            partition="persist:snote-services"
            allowpopups={false}
          />
        ) : (
          <div className="service-launchpad">
            <div className="service-launch-card">
              <div className="service-launch-head">
                <Server size={22} style={{ color: 'var(--accent)' }} />
                <div>
                  <div className="service-launch-title">{activePreset.name}</div>
                  <div className="service-launch-sub">
                    {activePreset.description ||
                      '连接任意本机端口运行的科研前端（Jupyter / CIF / SymPy / Streamlit）'}
                  </div>
                </div>
              </div>

              <div className="service-launch-meta">
                <div>
                  <span className="meta-k">目标地址</span>
                  <code>{currentUrl}</code>
                </div>
                <div>
                  <span className="meta-k">启动命令</span>
                  <code>{activePreset.command || '（未配置命令，请在外部终端启动后点重新探测）'}</code>
                </div>
                <div>
                  <span className="meta-k">端口状态</span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {status?.error ? `未连接 (${status.error})` : '等待连接'}
                  </span>
                </div>
              </div>

              <div className="service-launch-actions">
                <button
                  className="pill-btn primary"
                  disabled={starting || !activePreset.command.trim()}
                  onClick={() => void handleStartService()}
                >
                  <Play size={13} />
                  {starting ? '正在唤起服务…' : '一键唤起本地服务'}
                </button>
                <button
                  className="pill-btn"
                  onClick={() => void refreshStatus(currentUrl)}
                >
                  <RefreshCw size={13} />
                  连接已运行端口
                </button>
                {onOpenPluginsPane && !hasPresets && (
                  <button className="pill-btn" onClick={onOpenPluginsPane}>
                    前往插件市场安装
                  </button>
                )}
                <button
                  className="pill-btn"
                  onClick={() => setShowConfig((v) => !v)}
                >
                  <Settings2 size={13} />
                  修改端口或命令
                </button>
              </div>
            </div>
          </div>
        )}

        {showLogs && (
          <div className="service-logs-pane">
            <div className="service-logs-head">
              <span>SERVICE CONSOLE</span>
              <button
                className="mini-action-btn"
                onClick={() => setShowLogs(false)}
              >
                收起
              </button>
            </div>
            <pre className="service-logs-pre">
              {(status?.logs && status.logs.length > 0
                ? status.logs
                : ['暂无控制台日志。点击「唤起服务」后将实时捕获 stdout/stderr（Jupyter token 链接会自动识别）。']
              ).join('\n')}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
