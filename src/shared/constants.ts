import type { AppConfig } from './types.js';

export const DEFAULT_CONFIG: Omit<AppConfig, 'images'> = {
  audioDeviceId: null,
  threshold: 0.15,
  smoothingTimeConstant: 0.3,
  pollingInterval: 50,
  lipSyncCycleMs: 150,
  transparentBackground: true,
  backgroundColor: '#00FF00',
  blinkIntervalBase: 4000,
  blinkIntervalVariance: 2000,
  blinkTransitionDuration: 80,
  swayAmplitudePercent: 1.5,
  swayPeriodMs: 3000,
  overlaysEnabled: true,
  overlays: [],
};

/** オーバーレイの上限枚数（固定の制約なので DEFAULT_CONFIG には入れない） */
export const MAX_OVERLAY_ITEMS = 10;

/** オーバーレイの配置の既定値（固定の制約なので DEFAULT_CONFIG には入れない） */
export const OVERLAY_PLACEMENT_DEFAULT = { x: 50, y: 50, scale: 100 } as const;
export const OVERLAY_PLACEMENT_RANGE = {
  x: { min: -50, max: 150, step: 1 },
  y: { min: -50, max: 150, step: 1 },
  scale: { min: 10, max: 300, step: 1 },
} as const;

export const FFT_SIZE = 256;

export const PREVIEW_SERVER_PORT = 3000;
