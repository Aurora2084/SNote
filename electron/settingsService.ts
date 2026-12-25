import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppSettings, LocalServicePreset } from '../shared/types';

export const DEFAULT_SERVICE_PRESETS: LocalServicePreset[] = [];

export const DEFAULT_SETTINGS: AppSettings = {
  lastVault: null,
  recentVaults: [],
  typstPath: 'typst',
  theme: 'light',
  previewMode: 'note',
  editorFontSize: 15,
  autoUpdateLinks: true,
  snippetsEnabled: true,
  hsnipsPath: '',
  ragApiBaseUrl: 'https://api.deepseek.com/v1',
  ragApiKey: '',
  ragEmbeddingModel: '',
  ragChatModel: 'deepseek-flash',
  servicePresets: [],
  disabledPluginIds: [],
  imagePasteMode: 'ask',
  imageLocalDir: 'Assets',
  picgoServerUrl: 'http://127.0.0.1:36677/upload',
};

export class SettingsService {
  private filePath: string;
  private cached: AppSettings | null = null;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'snote-settings.json');
  }

  async load(): Promise<AppSettings> {
    if (this.cached) return { ...this.cached };
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      this.cached = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        ragApiBaseUrl:
          parsed.ragApiBaseUrl && parsed.ragApiBaseUrl.trim()
            ? parsed.ragApiBaseUrl
            : DEFAULT_SETTINGS.ragApiBaseUrl,
        ragChatModel:
          parsed.ragChatModel &&
          parsed.ragChatModel.trim() &&
          parsed.ragChatModel.trim() !== 'deepseek-chat'
            ? parsed.ragChatModel
            : DEFAULT_SETTINGS.ragChatModel,
        recentVaults: Array.isArray(parsed.recentVaults)
          ? parsed.recentVaults.slice(0, 10)
          : [],
        servicePresets: Array.isArray(parsed.servicePresets)
          ? parsed.servicePresets
          : [],
        disabledPluginIds: Array.isArray(parsed.disabledPluginIds)
          ? parsed.disabledPluginIds
          : [],
        imagePasteMode:
          parsed.imagePasteMode === 'ask' ||
          parsed.imagePasteMode === 'local' ||
          parsed.imagePasteMode === 'picgo'
            ? parsed.imagePasteMode
            : DEFAULT_SETTINGS.imagePasteMode,
        imageLocalDir:
          parsed.imageLocalDir && parsed.imageLocalDir.trim()
            ? parsed.imageLocalDir.trim()
            : DEFAULT_SETTINGS.imageLocalDir,
        picgoServerUrl:
          parsed.picgoServerUrl && parsed.picgoServerUrl.trim()
            ? parsed.picgoServerUrl.trim()
            : DEFAULT_SETTINGS.picgoServerUrl,
      };
    } catch {
      this.cached = { ...DEFAULT_SETTINGS };
    }
    return { ...this.cached };
  }

  async update(partial: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.load();
    const next: AppSettings = {
      ...current,
      ...partial,
    };

    if (partial.lastVault) {
      const list = [
        partial.lastVault,
        ...next.recentVaults.filter((v) => v !== partial.lastVault),
      ].slice(0, 10);
      next.recentVaults = list;
    }

    this.cached = next;
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(next, null, 2), 'utf-8');
    return { ...next };
  }
}
