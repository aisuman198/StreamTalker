import type { AppConfig, FaceState } from './types.js';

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
  canvasMargin: 'none',
  overlaysEnabled: true,
  overlays: [],
};

/** オーバーレイの上限枚数（固定の制約なので DEFAULT_CONFIG には入れない） */
export const MAX_OVERLAY_ITEMS = 10;

/** オーバーレイの配置の既定値（固定の制約なので DEFAULT_CONFIG には入れない） */
export const OVERLAY_PLACEMENT_DEFAULT = { x: 50, y: 50, scale: 100, rotation: 0 } as const;
/** オーバーレイが縦の揺れと同期するかの既定値（配置の数値とは別に持つ） */
export const OVERLAY_FOLLOW_SWAY_DEFAULT = true;
/** オーバーレイをキャラ本体の後ろに描くかの既定値（false = 手前） */
export const OVERLAY_BEHIND_CHARACTER_DEFAULT = false;
export const OVERLAY_PLACEMENT_RANGE = {
  x: { min: -50, max: 150, step: 1 },
  y: { min: -50, max: 150, step: 1 },
  scale: { min: 10, max: 300, step: 1 },
  rotation: { min: -180, max: 180, step: 1 },
} as const;

/** 表示枠の余白の選択肢（固定の制約なので DEFAULT_CONFIG には入れない） */
export const CANVAS_MARGIN_VALUES = ['none', 'wide'] as const;

/**
 * 余白 'wide' のときの各辺の余白。キャラ画像の幅・高さに対する割合（0.5 = キャラの 50%）。
 * OVERLAY_PLACEMENT_RANGE の x / y（-50〜150）と一致し、アイテムの中心がどこでもキャンバス内に入る
 */
export const CANVAS_MARGIN_WIDE_RATIO = 0.5;

/** 起動直後・状態がまだ届いていないときの顔（口閉じ・目開き） */
export const NEUTRAL_FACE_STATE: Readonly<FaceState> = { mouth: 'closed', eye: 'open' };

/**
 * 扱える画像の拡張子。/api/image が配信を許可する範囲と、アイテムとして追加できる範囲の両方に使う
 * （範囲がずれると、追加できるのに 403 で表示されない画像ができる）
 */
export const SUPPORTED_IMAGE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'];

export const FFT_SIZE = 256;

export const PREVIEW_SERVER_PORT = 3000;
