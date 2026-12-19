import ElectronStore from 'electron-store';
import { DEFAULT_CONFIG } from '../shared/constants.js';
import { normalizeCanvasMargin, normalizeOverlays, normalizeOverlaysEnabled } from '../shared/overlays.js';
import type { AppConfig, ImageConfig } from '../shared/types.js';

const DEFAULT_IMAGE_CONFIG: ImageConfig = {
  'closed_open': '',
  'open_open': '',
};

function createStore() {
  return new ElectronStore<AppConfig>({
    name: 'stream-talker-config',
    defaults: {
      ...DEFAULT_CONFIG,
      images: DEFAULT_IMAGE_CONFIG,
    },
  });
}

export class ConfigStore {
  private store: ReturnType<typeof createStore> | null = null;

  init(): void {
    this.store = createStore();
  }

  get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    if (!this.store) throw new Error('ConfigStore not initialized');
    return this.store.get(key);
  }

  set<K extends keyof AppConfig>(key: K, value: AppConfig[K]): void {
    if (!this.store) throw new Error('ConfigStore not initialized');
    this.store.set(key, value);
  }

  getAll(): AppConfig {
    if (!this.store) throw new Error('ConfigStore not initialized');
    const raw = this.store.store;
    return {
      ...raw,
      overlays: normalizeOverlays(raw.overlays),
      overlaysEnabled: normalizeOverlaysEnabled(raw.overlaysEnabled),
      canvasMargin: normalizeCanvasMargin(raw.canvasMargin),
    };
  }

  setAll(config: Partial<AppConfig>): void {
    if (!this.store) throw new Error('ConfigStore not initialized');
    const normalized: Partial<AppConfig> = { ...config };
    if ('overlays' in normalized) normalized.overlays = normalizeOverlays(normalized.overlays);
    if ('overlaysEnabled' in normalized) {
      normalized.overlaysEnabled = normalizeOverlaysEnabled(normalized.overlaysEnabled);
    }
    if ('canvasMargin' in normalized) normalized.canvasMargin = normalizeCanvasMargin(normalized.canvasMargin);
    // 1 回の書き込みにまとめる（キーごとに set するとそのたびにファイルへ同期書き込みされる）
    if (Object.keys(normalized).length === 0) return;
    this.store.set(normalized);
  }
}
