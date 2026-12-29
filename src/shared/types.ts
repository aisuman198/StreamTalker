// 口の状態
export type MouthState = 'open' | 'half' | 'closed';

// 目の状態
export type EyeState = 'open' | 'half' | 'closed';

// 顔全体の状態
export interface FaceState {
  mouth: MouthState;
  eye: EyeState;
}

// 画像設定（可変パターン。未設定はフォールバックで解決）
export type ImageStateKey = `${MouthState}_${EyeState}`;

export interface ImageConfig {
  // 必須（最低限）
  'closed_open': string;   // 口閉・目開（ニュートラル）
  'open_open': string;     // 口開・目開（発話中）
  // 省略可能
  'half_open'?: string;
  'closed_half'?: string;
  'closed_closed'?: string;
  'open_half'?: string;
  'open_closed'?: string;
  'half_half'?: string;
  'half_closed'?: string;
}

// アバターに重ねる装飾アイテム（キャラ画像と同じ大きさの透過 PNG を想定）
export interface OverlayItem {
  /** 行を見分ける一意 ID */
  id: string;
  /** 画像の絶対パス（/api/config 応答では /api/image の URL に書き換え済み） */
  src: string;
  /** アイテムごとの表示 ON/OFF */
  enabled: boolean;
  /** アイテム中心の横位置。キャラ画像の幅に対する %（50 = 中央） */
  x: number;
  /** アイテム中心の縦位置。キャラ画像の高さに対する %（50 = 中央） */
  y: number;
  /** 大きさ %。100 で素材の 1px がキャラ画像の 1px と同じ大きさ */
  scale: number;
  /** 回転角（度、時計回りが正）。アイテムの中心が軸 */
  rotation: number;
  /** 縦の揺れ (sway) と同期するか。false のアイテムは揺れずに固定表示 */
  followSway: boolean;
  /** キャラ本体の後ろに描くか。true のアイテムは配列内で false のアイテムより前に並ぶ */
  behindCharacter: boolean;
}

// 表示枠の余白（none = 余白なし、wide = キャラの周囲に上下左右 1/2 個分の余白）
export type CanvasMargin = 'none' | 'wide';

// アプリ全体の設定
export interface AppConfig {
  images: ImageConfig;
  audioDeviceId: string | null;   // null = デフォルトデバイス
  threshold: number;               // 口開閉の音量閾値 (0.0 ~ 1.0)
  smoothingTimeConstant: number;   // 音量平滑化係数
  pollingInterval: number;         // AnalyserNode読み取り間隔 (ms)
  lipSyncCycleMs: number;          // リップシンク1ステップの時間 (ms)
  transparentBackground: boolean;  // 背景を透明にする（OBSでクロマキー不要）
  backgroundColor: string;         // Canvas 背景色（OBS クロマキー用）
  blinkIntervalBase: number;       // 瞬き間隔の基準値 (ms)
  blinkIntervalVariance: number;   // 瞬き間隔のばらつき (ms)
  blinkTransitionDuration: number; // 瞬き遷移時間 (ms)
  swayAmplitudePercent: number;    // 上下揺れの振れ幅（キャラ画像の高さに対する %）
  swayPeriodMs: number;            // 上下揺れ 1 往復の時間 (ms)
  canvasMargin: CanvasMargin;      // 表示枠の余白（装飾アイテムがキャラの外にはみ出せるようにする）
  overlaysEnabled: boolean;        // 装飾アイテム全体の ON/OFF
  overlays: OverlayItem[];         // 装飾アイテム（配列順 = 重ね順、後ろほど手前。behindCharacter のものが先頭に並ぶ）
}
