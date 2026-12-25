import React, { useEffect, useState } from 'react';
import { CloudUpload, HardDrive, ImagePlus, X } from 'lucide-react';

export interface PasteImagePreviewData {
  dataUrl: string;
  mimeType: string;
  suggestedName: string;
  width?: number;
  height?: number;
  byteLength?: number;
}

interface ImagePasteModalProps {
  open: boolean;
  image: PasteImagePreviewData | null;
  localDir: string;
  picgoServerUrl: string;
  initialError?: string | null;
  onCancel: () => void;
  onConfirm: (
    target: 'local' | 'picgo',
    options: { filename: string; caption: string; remember: boolean }
  ) => Promise<string | null>;
}

function formatByteSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ImagePasteModal: React.FC<ImagePasteModalProps> = ({
  open,
  image,
  localDir,
  picgoServerUrl,
  initialError = null,
  onCancel,
  onConfirm,
}) => {
  const [filename, setFilename] = useState('');
  const [caption, setCaption] = useState('');
  const [remember, setRemember] = useState(false);
  const [submitting, setSubmitting] = useState<'local' | 'picgo' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && image) {
      setFilename(image.suggestedName);
      setCaption('');
      setRemember(false);
      setSubmitting(null);
      setErrorMsg(initialError ?? null);
    }
  }, [open, image, initialError]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onCancel]);

  if (!open || !image) return null;

  const sizeLabel = formatByteSize(image.byteLength);
  const metaParts: string[] = [];
  if (image.width && image.height) {
    metaParts.push(`${image.width} × ${image.height}`);
  }
  if (sizeLabel) {
    metaParts.push(sizeLabel);
  }
  metaParts.push(image.mimeType);

  const handleAction = async (target: 'local' | 'picgo') => {
    if (submitting) return;
    setSubmitting(target);
    setErrorMsg(null);
    const err = await onConfirm(target, {
      filename: filename.trim() || image.suggestedName,
      caption: caption.trim(),
      remember,
    });
    if (err) {
      setErrorMsg(err);
      setSubmitting(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!submitting) onCancel();
      }}
    >
      <div
        className="modal-card"
        style={{ width: 520 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            borderBottom: '1px solid var(--border-color)',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 13.5,
              fontWeight: 600,
              color: 'var(--text-bright)',
            }}
          >
            <ImagePlus size={15} style={{ color: 'var(--accent-text)' }} />
            粘贴剪切板图片
          </span>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            disabled={Boolean(submitting)}
            onClick={onCancel}
          >
            <X size={15} />
          </button>
        </div>

        <div className="settings-body" style={{ gap: 12 }}>
          <div className="image-paste-preview">
            <img src={image.dataUrl} alt="剪切板图片预览" />
          </div>
          <div className="image-paste-meta">{metaParts.join(' · ')}</div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              文件名
            </label>
            <input
              className="search-input"
              value={filename}
              disabled={Boolean(submitting)}
              onChange={(e) => setFilename(e.target.value)}
              placeholder={image.suggestedName}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              图注（留空插入 #image，填写插入 #figure）
            </label>
            <input
              className="search-input"
              value={caption}
              disabled={Boolean(submitting)}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="可选，例如：系统架构图"
            />
          </div>

          <label className="image-paste-remember">
            <input
              type="checkbox"
              checked={remember}
              disabled={Boolean(submitting)}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>记住我的选择，下次直接按此方式粘贴（可在设置中修改）</span>
          </label>

          {errorMsg && <div className="image-paste-error">{errorMsg}</div>}

          <div
            style={{
              fontSize: 11.5,
              color: 'var(--text-faint)',
              lineHeight: 1.4,
            }}
          >
            本地保存目录：<code>{localDir || 'Assets'}</code> · PicGo 接口：
            <code>{picgoServerUrl}</code>
          </div>

          <div className="image-paste-actions">
            <button
              type="button"
              className="pill-btn"
              disabled={Boolean(submitting)}
              onClick={onCancel}
            >
              取消
            </button>
            <button
              type="button"
              className="pill-btn"
              disabled={Boolean(submitting)}
              onClick={() => void handleAction('local')}
            >
              <HardDrive size={13} />
              {submitting === 'local'
                ? '正在保存到本地…'
                : `保存到本地 (${localDir || 'Assets'})`}
            </button>
            <button
              type="button"
              className="pill-btn primary"
              disabled={Boolean(submitting)}
              onClick={() => void handleAction('picgo')}
            >
              <CloudUpload size={13} />
              {submitting === 'picgo'
                ? '正在上传到 PicGo…'
                : '上传到 PicGo 图床'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
