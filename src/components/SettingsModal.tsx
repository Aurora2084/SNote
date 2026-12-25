import React, { useEffect, useState } from 'react';
import { CheckCircle2, FolderOpen, X, XCircle } from 'lucide-react';
import type { AppSettings, TestPicgoResult, TypstCheckResult } from '../../shared/types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  hsnipsInfo?: { sourcePath: string; isBundled: boolean; count: number } | null;
  onReloadHsnips?: (customPath?: string) => Promise<void>;
  onOpenSnippetsReference?: () => void;
  onClose: () => void;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onOpenVaultPath: (vaultPath: string) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  hsnipsInfo,
  onReloadHsnips,
  onOpenSnippetsReference,
  onClose,
  onUpdateSettings,
  onOpenVaultPath,
}) => {
  const [typstPathInput, setTypstPathInput] = useState(settings.typstPath);
  const [checkResult, setCheckResult] = useState<TypstCheckResult | null>(null);
  const [hsnipsPathInput, setHsnipsPathInput] = useState(settings.hsnipsPath);
  const [ragBaseUrl, setRagBaseUrl] = useState(settings.ragApiBaseUrl);
  const [ragApiKey, setRagApiKey] = useState(settings.ragApiKey);
  const [ragEmbModel, setRagEmbModel] = useState(settings.ragEmbeddingModel);
  const [ragChatModel, setRagChatModel] = useState(settings.ragChatModel);
  const [ragRebuildMsg, setRagRebuildMsg] = useState<string | null>(null);
  const [imageLocalDirInput, setImageLocalDirInput] = useState(
    settings.imageLocalDir
  );
  const [picgoUrlInput, setPicgoUrlInput] = useState(settings.picgoServerUrl);
  const [picgoTestResult, setPicgoTestResult] = useState<TestPicgoResult | null>(
    null
  );

  useEffect(() => {
    if (open) {
      setTypstPathInput(settings.typstPath);
      setHsnipsPathInput(settings.hsnipsPath);
      setRagBaseUrl(settings.ragApiBaseUrl);
      setRagApiKey(settings.ragApiKey);
      setRagEmbModel(settings.ragEmbeddingModel);
      setRagChatModel(settings.ragChatModel);
      setRagRebuildMsg(null);
      setImageLocalDirInput(settings.imageLocalDir);
      setPicgoUrlInput(settings.picgoServerUrl);
      setPicgoTestResult(null);
      void window.snoteAPI.checkTypst(settings.typstPath).then(setCheckResult);
    }
  }, [open, settings]);

  if (!open) return null;

  const testTypst = async () => {
    await onUpdateSettings({ typstPath: typstPathInput.trim() || 'typst' });
    const res = await window.snoteAPI.checkTypst(typstPathInput.trim() || 'typst');
    setCheckResult(res);
  };

  const testPicgo = async () => {
    const nextLocalDir = imageLocalDirInput.trim() || 'Assets';
    const nextUrl = picgoUrlInput.trim() || 'http://127.0.0.1:36677/upload';
    setImageLocalDirInput(nextLocalDir);
    setPicgoUrlInput(nextUrl);
    await onUpdateSettings({
      imageLocalDir: nextLocalDir,
      picgoServerUrl: nextUrl,
    });
    const res = await window.snoteAPI.testPicgoServer(nextUrl);
    setPicgoTestResult(res);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 600 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 18px',
            borderBottom: '1px solid var(--border-color)',
          }}
        >
          <strong style={{ fontSize: 14, color: 'var(--text-bright)' }}>
            SNote 设置
          </strong>
          <button className="icon-btn icon-btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="settings-body">
          <div className="settings-row">
            <div className="settings-label">
              <strong>界面主题</strong>
              <span>切换编辑器与预览页面的深色 / 浅色外观</span>
            </div>
            <div className="segmented">
              <button
                className={`segmented-btn ${settings.theme === 'dark' ? 'active' : ''}`}
                onClick={() => void onUpdateSettings({ theme: 'dark' })}
              >
                深色
              </button>
              <button
                className={`segmented-btn ${settings.theme === 'light' ? 'active' : ''}`}
                onClick={() => void onUpdateSettings({ theme: 'light' })}
              >
                浅色
              </button>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-label">
              <strong>默认 Typst 预览模式</strong>
              <span>适应笔记模式随主题切换；纸张模式保留原生分页</span>
            </div>
            <div className="segmented">
              <button
                className={`segmented-btn ${settings.previewMode === 'note' ? 'active' : ''}`}
                onClick={() => void onUpdateSettings({ previewMode: 'note' })}
              >
                适应笔记
              </button>
              <button
                className={`segmented-btn ${settings.previewMode === 'paper' ? 'active' : ''}`}
                onClick={() => void onUpdateSettings({ previewMode: 'paper' })}
              >
                纸张排版
              </button>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-label">
              <strong>编辑器字体大小 ({settings.editorFontSize}px)</strong>
              <span>调整 CodeMirror Typst 源码字号</span>
            </div>
            <input
              type="range"
              min={12}
              max={22}
              value={settings.editorFontSize}
              onChange={(e) =>
                void onUpdateSettings({ editorFontSize: Number(e.target.value) })
              }
            />
          </div>

          <div className="settings-row">
            <div className="settings-label">
              <strong>重命名笔记时自动更新双链</strong>
              <span>仿照 Obsidian，在全库中同步重写指向被重命名笔记的 [[wikilink]]</span>
            </div>
            <input
              type="checkbox"
              checked={settings.autoUpdateLinks}
              onChange={(e) =>
                void onUpdateSettings({ autoUpdateLinks: e.target.checked })
              }
            />
          </div>

          <div
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div className="settings-row">
              <div className="settings-label">
                <strong>图片粘贴与图床 (PicGo)</strong>
                <span>粘贴剪切板图片时选择保存到本地 Vault 目录或上传到 PicGo 图床</span>
              </div>
              <div className="segmented">
                <button
                  className={`segmented-btn ${settings.imagePasteMode === 'ask' ? 'active' : ''}`}
                  onClick={() => void onUpdateSettings({ imagePasteMode: 'ask' })}
                >
                  每次询问
                </button>
                <button
                  className={`segmented-btn ${settings.imagePasteMode === 'local' ? 'active' : ''}`}
                  onClick={() => void onUpdateSettings({ imagePasteMode: 'local' })}
                >
                  保存到本地
                </button>
                <button
                  className={`segmented-btn ${settings.imagePasteMode === 'picgo' ? 'active' : ''}`}
                  onClick={() => void onUpdateSettings({ imagePasteMode: 'picgo' })}
                >
                  上传到 PicGo
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span
                style={{
                  fontSize: 12,
                  color: 'var(--text-muted)',
                  width: 96,
                  flexShrink: 0,
                }}
              >
                本地保存目录
              </span>
              <input
                className="search-input"
                value={imageLocalDirInput}
                onChange={(e) => setImageLocalDirInput(e.target.value)}
                onBlur={() => {
                  const trimmed = imageLocalDirInput.trim() || 'Assets';
                  setImageLocalDirInput(trimmed);
                  if (trimmed !== settings.imageLocalDir) {
                    void onUpdateSettings({ imageLocalDir: trimmed });
                  }
                }}
                placeholder="Assets"
              />
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span
                style={{
                  fontSize: 12,
                  color: 'var(--text-muted)',
                  width: 96,
                  flexShrink: 0,
                }}
              >
                PicGo-Server
              </span>
              <input
                className="search-input"
                value={picgoUrlInput}
                onChange={(e) => setPicgoUrlInput(e.target.value)}
                placeholder="http://127.0.0.1:36677/upload"
              />
              <button className="pill-btn" onClick={() => void testPicgo()}>
                测试并保存
              </button>
            </div>

            {picgoTestResult && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: picgoTestResult.reachable ? 'var(--success)' : 'var(--danger)',
                }}
              >
                {picgoTestResult.reachable ? (
                  <>
                    <CheckCircle2 size={14} />
                    <span>{picgoTestResult.message}</span>
                  </>
                ) : (
                  <>
                    <XCircle size={14} />
                    <span>{picgoTestResult.message}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div className="settings-row">
              <div className="settings-label">
                <strong>HyperSnips 代码片段补全 (typst.hsnips)</strong>
                <span>
                  支持数学模式自动展开（如 lm, dm, xhat, bmat2, \alpha）与 Tab 占位符跳转
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.snippetsEnabled}
                onChange={(e) =>
                  void onUpdateSettings({ snippetsEnabled: e.target.checked })
                }
              />
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="search-input"
                value={hsnipsPathInput}
                onChange={(e) => setHsnipsPathInput(e.target.value)}
                placeholder="留空自动使用内置/D:\learn\hsnips\typst.hsnips"
              />
              <button
                className="pill-btn"
                onClick={() => {
                  void window.snoteAPI.selectHsnipsFile().then(async (picked) => {
                    if (!picked) return;
                    setHsnipsPathInput(picked);
                    await onUpdateSettings({ hsnipsPath: picked });
                    await onReloadHsnips?.(picked);
                  });
                }}
              >
                浏览
              </button>
              <button
                className="pill-btn"
                onClick={() => {
                  const trimmed = hsnipsPathInput.trim();
                  void onUpdateSettings({ hsnipsPath: trimmed }).then(() =>
                    onReloadHsnips?.(trimmed)
                  );
                }}
              >
                重载
              </button>
            </div>
            {hsnipsInfo && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: 11.5,
                  color: 'var(--text-muted)',
                }}
              >
                <span>
                  已加载 {hsnipsInfo.count} 条规则（来源：{hsnipsInfo.sourcePath}）
                </span>
                {onOpenSnippetsReference && (
                  <button
                    className="mini-action-btn"
                    onClick={() => {
                      onClose();
                      onOpenSnippetsReference();
                    }}
                  >
                    查看补全规则
                  </button>
                )}
              </div>
            )}
          </div>

          <div
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div className="settings-label">
              <strong>Typst CLI 可执行文件路径</strong>
              <span>默认使用系统 PATH 中的 typst，也可填写自定义可执行文件绝对路径</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="search-input"
                value={typstPathInput}
                onChange={(e) => setTypstPathInput(e.target.value)}
                placeholder="typst"
              />
              <button className="pill-btn" onClick={() => void testTypst()}>
                检测并保存
              </button>
            </div>
            {checkResult && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: checkResult.available ? 'var(--success)' : 'var(--danger)',
                }}
              >
                {checkResult.available ? (
                  <>
                    <CheckCircle2 size={14} />
                    <span>可用：{checkResult.version}</span>
                  </>
                ) : (
                  <>
                    <XCircle size={14} />
                    <span>不可用：{checkResult.error}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div className="settings-label">
              <strong>大模型与双链 RAG 接口（默认接入 DeepSeek）</strong>
              <span>
                用于手动触发「AI 重构与双链关联」及 RAG 问答；向量检索默认使用本地离线 GraphRAG，无需 Embedding Key
              </span>
            </div>
            <input
              className="search-input"
              value={ragBaseUrl}
              onChange={(e) => setRagBaseUrl(e.target.value)}
              placeholder="API Base URL（默认 https://api.deepseek.com/v1）"
            />
            <input
              className="search-input"
              type="password"
              value={ragApiKey}
              onChange={(e) => setRagApiKey(e.target.value)}
              placeholder="DeepSeek API Key（或配置系统环境变量 DEEPSEEK_API_KEY）"
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="search-input"
                value={ragChatModel}
                onChange={(e) => setRagChatModel(e.target.value)}
                placeholder="Chat 模型（默认 deepseek-flash，即 DeepSeek V4.1 Flash）"
              />
              <input
                className="search-input"
                value={ragEmbModel}
                onChange={(e) => setRagEmbModel(e.target.value)}
                placeholder="Embedding 模型（可选，留空用本地）"
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="pill-btn"
                onClick={() => {
                  const nextBase = ragBaseUrl.trim() || 'https://api.deepseek.com/v1';
                  const nextModel = ragChatModel.trim() || 'deepseek-flash';
                  setRagBaseUrl(nextBase);
                  setRagChatModel(nextModel);
                  void onUpdateSettings({
                    ragApiBaseUrl: nextBase,
                    ragApiKey: ragApiKey.trim(),
                    ragEmbeddingModel: ragEmbModel.trim(),
                    ragChatModel: nextModel,
                  }).then(async () => {
                    const s = await window.snoteAPI.rebuildRagIndex();
                    setRagRebuildMsg(
                      `已保存并重建索引：${s.noteCount} 笔记 · ${s.chunkCount} 切片`
                    );
                  });
                }}
              >
                保存接口设置并重建索引
              </button>
              <button
                className="pill-btn"
                onClick={() => {
                  setRagBaseUrl('https://api.deepseek.com/v1');
                  setRagChatModel('deepseek-flash');
                  setRagEmbModel('');
                }}
              >
                恢复 DeepSeek 默认
              </button>
              {ragRebuildMsg && (
                <span style={{ fontSize: 11.5, color: 'var(--success)' }}>
                  {ragRebuildMsg}
                </span>
              )}
            </div>
          </div>

          {settings.recentVaults.length > 0 && (
            <div
              style={{
                borderTop: '1px solid var(--border-subtle)',
                paddingTop: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <strong style={{ fontSize: 12.5, color: 'var(--text-bright)' }}>
                最近打开的笔记库
              </strong>
              {settings.recentVaults.map((v) => (
                <div
                  key={v}
                  className="switcher-item"
                  style={{ padding: '6px 10px' }}
                  onClick={() => {
                    void onOpenVaultPath(v);
                    onClose();
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <FolderOpen size={13} style={{ color: 'var(--accent-text)' }} />
                    {v}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
