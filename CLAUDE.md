# CLAUDE.md — StreamTalker 開発ガイド

このファイルは AI アシスタント（Claude Code など）向けの開発コンテキストです。

## プロジェクト概要

**StreamTalker** は Electron + TypeScript 製のリップシンクアプリです。
マイク音声を解析して顔画像を切り替え、OBS の BrowserSource でくちぱくアニメーションを表示します。

## 技術スタック

| 要素 | 内容 |
|------|------|
| フレームワーク | Electron |
| 言語 | TypeScript |
| バンドラー | Vite |
| テスト | Vitest + happy-dom |
| 設定永続化 | electron-store |

## よく使うコマンド

```bash
npm test        # テスト実行（290件）
npm run build   # ビルド
npm start       # アプリ起動
```

---

## アーキテクチャ

### 3ウィンドウ構成

```
main プロセス
├── コントロールウィンドウ (control/)   ← 設定UI
├── プレビューウィンドウ  (renderer/)  ← Canvas アニメーション
└── HTTP サーバー (server.ts, port 3000) ← OBS BrowserSource 向け
```

### データフロー

```
マイク入力
  → AudioAnalyser（音量解析）
    → StateManager（FaceState 生成）
      → FaceRenderer（Canvas 描画）
      → IPC → main プロセス → server.ts pushState()
                                → SSE → OBS BrowserSource
```

### IPC フロー（設定変更）

```
コントロールUI → ipcClient.setConfig()
  → ipcHandlers.ts（CONFIG_SET）
    → configStore.setAll()
    → BrowserWindow.getAllWindows().forEach → CONFIG_UPDATED ブロードキャスト（送信元ウィンドウは除く）
      → プレビューウィンドウ受信 → applyRendererConfig()
```

---

## ファイル構成

```
src/
  main/
    index.ts          # エントリーポイント（ウィンドウ生成）
    windowManager.ts  # BrowserWindow 生成・管理（backgroundThrottling: false）
    ipcHandlers.ts    # IPC ハンドラ（設定読み書き・FaceState 受信）
    configStore.ts    # electron-store ラッパー
    server.ts         # 静的ファイルサーバー（/api/config, /api/state, /api/image, SSE）
    preload.ts        # contextBridge で IPC を公開
  renderer/
    index.ts          # エントリーポイント（Electron / OBS 両モード）
    FaceRenderer.ts   # Canvas 描画クラス
    AudioAnalyser.ts  # Web Audio API でマイク音量解析
    BlinkStateMachine.ts  # 瞬きアニメーション状態機械
    StateManager.ts   # FaceState 統括（AudioAnalyser + BlinkStateMachine）
    ipcClient.ts      # renderer → IPC クライアント（OBS モードでは HTTP ポーリング）
  control/
    index.ts          # エントリーポイント
    SettingsPanel.ts  # スライダー設定 UI
    AudioDeviceSelector.ts  # マイクデバイス選択
    ImagePicker.ts    # 顔画像選択
    OverlayPicker.ts  # 装飾アイテム（オーバーレイ）の追加・並べ替え・ON/OFF・配置（位置・大きさ）UI
    tabs.ts           # 設定画面のタブ切り替え（画像 / アイテム / パラメーター）
  shared/
    types.ts          # AppConfig, FaceState, ImageConfig, ImageStateKey, OverlayItem
    constants.ts      # DEFAULT_CONFIG, MAX_OVERLAY_ITEMS, OVERLAY_PLACEMENT_DEFAULT / RANGE, FFT_SIZE, PREVIEW_SERVER_PORT
    overlays.ts       # normalizeOverlays / normalizeOverlaysEnabled（main / renderer 共用の正規化）
    ipcEvents.ts      # IPC チャンネル名定数
  test/
    setup.ts          # Vitest グローバルセットアップ（Electron/Canvas/MediaDevices モック）
```

---

## 主要な型（`src/shared/types.ts`）

```typescript
type MouthState = 'open' | 'half' | 'closed';
type EyeState   = 'open' | 'half' | 'closed';
type ImageStateKey = `${MouthState}_${EyeState}`;

interface FaceState { mouth: MouthState; eye: EyeState; }

interface ImageConfig {
  'closed_open': string;   // 必須: 口閉・目開（ニュートラル）
  'open_open': string;     // 必須: 口開・目開（発話中）
  // その他7パターンは省略可能
}

interface OverlayItem {
  id: string;       // 行を見分ける一意 ID
  src: string;      // 画像の絶対パス（/api/config 応答では /api/image の URL に書き換え済み）
  enabled: boolean; // アイテムごとの ON/OFF
  x: number;        // アイテム中心の横位置。キャラ画像（closed_open）の幅に対する %（50 = 中央）
  y: number;        // アイテム中心の縦位置。キャラ画像の高さに対する %
  scale: number;    // 大きさ %。100 で素材の 1px がキャラ画像の 1px と同じ大きさ
}

interface AppConfig {
  images: ImageConfig;
  audioDeviceId: string | null;
  threshold: number;               // 口開閉の音量閾値 (0.0 ~ 1.0)
  smoothingTimeConstant: number;   // 音量平滑化係数
  pollingInterval: number;         // AnalyserNode 読み取り間隔 (ms)
  lipSyncCycleMs: number;          // リップシンク 1 ステップの時間 (ms)
  backgroundColor: string;         // Canvas 背景色（OBS クロマキー用）
  blinkIntervalBase: number;       // 瞬き間隔の基準値 (ms)
  blinkIntervalVariance: number;   // 瞬き間隔のばらつき (ms)
  blinkTransitionDuration: number; // 瞬き遷移時間 (ms)
  swayAmplitudePercent: number;    // 上下揺れの振れ幅（Canvas の高さに対する %）
  swayPeriodMs: number;            // 上下揺れ 1 往復の時間 (ms)
  overlaysEnabled: boolean;        // 装飾アイテム全体の ON/OFF
  overlays: OverlayItem[];         // 装飾アイテム（配列順 = 重ね順、後ろほど手前）
}
```

## デフォルト設定（`src/shared/constants.ts`）

```typescript
export const DEFAULT_CONFIG: Omit<AppConfig, 'images'> = {
  audioDeviceId: null,
  threshold: 0.15,
  smoothingTimeConstant: 0.3,
  pollingInterval: 50,
  lipSyncCycleMs: 150,
  backgroundColor: '#00FF00',
  blinkIntervalBase: 4000,
  blinkIntervalVariance: 2000,
  blinkTransitionDuration: 80,
  swayAmplitudePercent: 1.5,
  swayPeriodMs: 3000,
  overlaysEnabled: true,
  overlays: [],
};

// 上限枚数は固定の制約なので DEFAULT_CONFIG には入れず別定数にする
export const MAX_OVERLAY_ITEMS = 10;

// 配置の既定値と範囲（これも固定の制約なので DEFAULT_CONFIG には入れない）
export const OVERLAY_PLACEMENT_DEFAULT = { x: 50, y: 50, scale: 100 } as const;
export const OVERLAY_PLACEMENT_RANGE = {
  x: { min: -50, max: 150, step: 1 },
  y: { min: -50, max: 150, step: 1 },
  scale: { min: 10, max: 300, step: 1 },
} as const;
```

---

## コード規約

### 定数はすべて DEFAULT_CONFIG から参照する

```typescript
// NG: マジック値をハードコード
const threshold = options.threshold ?? 0.15;

// OK: DEFAULT_CONFIG を参照
import { DEFAULT_CONFIG } from '../shared/constants';
const threshold = options.threshold ?? DEFAULT_CONFIG.threshold;
```

### Canvas 背景クリアは clearCanvas() を使う

`FaceRenderer` 内で背景クリアが必要な場合は `private clearCanvas()` を呼ぶ。
直接 `clearRect` + `fillStyle` + `fillRect` を書かない。

```typescript
// NG
this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
this.ctx.fillStyle = this.backgroundColor;
this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

// OK
this.clearCanvas();
```

### レンダラー設定適用は applyRendererConfig() を使う

初期化時・設定変更時の両方で `applyRendererConfig()` を使う。個別に `setImageConfig()` / `setBackgroundColor()` を直接呼ばない。

```typescript
// renderer/index.ts の applyRendererConfig を利用
if (config) {
  await applyRendererConfig(renderer, config);
}
```

### リソースクリーンアップのペア

`observe()` / `addEventListener()` には対応する `disconnect()` / `close()` を `beforeunload` でセットにする。

```typescript
resizeObserver.observe(document.body);
window.addEventListener('beforeunload', () => resizeObserver.disconnect());

// Electron モードでは StateManager も停止する
window.addEventListener('beforeunload', () => {
  renderer.stopLoop();
  resizeObserver.disconnect();
  stateManager.stop().catch(() => {});
});
```

### AppConfig にフィールドを追加する手順

1. `src/shared/types.ts` の `AppConfig` に追加
2. `src/shared/constants.ts` の `DEFAULT_CONFIG` にデフォルト値を追加
3. 対応する UI を `SettingsPanel` に追加（`SLIDER_CONFIGS` と constructor の `this.values` も更新）
4. `src/control/index.ts` で初期値の受け渡しと変更ハンドリングを追加
5. `src/renderer/index.ts` で設定受信と適用を確認

---

## モジュール解決ルール

`tsconfig.json` の `moduleResolution: "bundler"` に従い、相対 import には `.js` 拡張子を付ける。

```typescript
// main/ や shared/ からの import
import { DEFAULT_CONFIG } from '../shared/constants.js';
import type { AppConfig } from '../shared/types.js';

// renderer/ 内の import（.js あり）
import { FaceRenderer } from './FaceRenderer.js';
```

> **注意**: `renderer/index.ts` など Vite でバンドルされるファイルは拡張子なしでも動作するが、
> 一貫性のために `.js` を付けることを推奨する。

---

## テスト

### テスト実行

```bash
npm test
```

### テストモックの注意点

- `Canvas 2D Context` は `test/setup.ts` でグローバルモック済み
- 現在のモックには `clearRect`, `fillRect`, `drawImage`, `fillText`, `fillStyle`, `font`, `textAlign`, `textBaseline` が含まれる
- 新しい Canvas API を使う場合は `src/test/setup.ts` のモックに追加すること

```typescript
// src/test/setup.ts のモック現状
HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
  clearRect: vi.fn(),
  drawImage: vi.fn(),
  fillRect: vi.fn(),
  fillText: vi.fn(),
  fillStyle: '',
  font: '',
  textAlign: '',
  textBaseline: '',
} as unknown as CanvasRenderingContext2D);
```

- `AudioContext` は class ベースのモックで実装済み（`vi.fn().mockImplementation()` は new できない）
- `navigator.mediaDevices` は `vi.stubGlobal` でモック済み

### パストラバーサルテスト

Node.js の `http.get()` はパスを正規化するため、SPA fallback で 200 が返ることがある。
期待値は `[200, 403, 404]` のように許容範囲を持たせること。

---

## 設計上の決定事項

### OBS BrowserSource 対応

OBS の BrowserSource はブラウザとして動作するため、Electron IPC が使えない。
`ipcClient.ts` は実行環境を検出して切り替える：

- **Electron**: IPC（`window.electronAPI`）経由で設定取得・FaceState 送信
- **OBS BrowserSource**: HTTP ポーリング（3秒）で設定取得、SSE で FaceState 受信

### backgroundThrottling の無効化

OBS 配信中はプレビューウィンドウがバックグラウンドになるため、
`windowManager.ts` で `backgroundThrottling: false` を設定している。
これにより rAF・setInterval がスロットリングされず、アニメーションが正常に動作する。

### rAF ループと差分描画の併用

`FaceRenderer.startLoop()` は毎フレーム `draw()` を呼ぶ。
`updateState()` でも変化時に `draw()` を呼ぶため二重描画になるが、
`draw()` は冪等（同じ状態では同じ結果）なので問題ない。
rAF ループはアニメーション継続と Canvas の維持を目的とする。

### 装飾アイテム（オーバーレイ）

アバターの手前に重ねる透過画像（最大 `MAX_OVERLAY_ITEMS` = 10 枚）。口・目の状態に関係なく位置固定で、sway には追従する。素材の大きさは問わず、アイテムごとの `x` / `y` / `scale` で配置する。

- **配置の描画**: `drawOverlays` は基準画像（`closed_open` の解決済み URL を `setImageConfig` で 1 回だけ計算して保持）のピクセル空間で配置する。素材の幅 × `scale`% × (キャンバス幅 / 基準画像の幅) の大きさで、中心を (`x`% × 幅, `y`% × 高さ + sway の offsetY) に置く。基準画像か素材の natural サイズが取れないときは従来どおりキャンバス全面に描く。`x` / `y` / `scale` を持たない保存済みデータは `normalizeOverlays` が既定値で補完する
- **描画**: `FaceRenderer.draw()` で sway の `offsetY` を `currentSwayOffset()` で 1 回だけ計算し、顔と全オーバーレイで共有する。顔を描けたフレームだけ `drawOverlays(offsetY, faceImg)` を呼ぶ（配列順に描画 = 後ろほど手前）
- **配列は丸ごと置き換え**: `overlays` は配列なので control 側ではマージせず丸ごと置き換える。`DEFAULT_CONFIG.overlays` は共有配列なので書き換えない（コピーして使う）
- **正規化の一元化**: `normalizeOverlays` / `normalizeOverlaysEnabled`（`shared/overlays.ts`）に集約。`configStore` の `getAll` / `setAll` と `applyRendererConfig` で使う
- **OBS 対応**: `server.ts` の `rewriteImagePaths` は `images` に加えて `overlays[].src` も `/api/image` URL に書き換える
- **世代カウンタ**: `applyRendererConfig` は renderer ごとの世代カウンタを持ち、画像ロード中に新しい呼び出しが来たら古い呼び出しは適用せず、最後の呼び出しだけが適用を完了する
- **対応拡張子**: `OverlayPicker` の `SUPPORTED_EXTENSIONS` は `server.ts` の `IMAGE_EXTENSIONS` と揃える必要がある（片方だけ変えると対象外が 403 で表示されない）
- **反映タイミング**: アイテムタブの操作（追加・削除・並べ替え・個別 / 全体 ON/OFF・x / y / scale・リセット）はすべて即時に自動保存される（保存ボタン不要）。他タブ（画像・パラメーター）は従来どおり保存ボタン。OBS には既存のポーリング（3 秒）で反映される
- **自動保存（`control/index.ts`）**: `OverlayPicker` の `onChange` 1 本で、`overlays` と `overlaysEnabled` だけを `setConfig` に送る（他タブの未保存の編集を巻き込まない）。約 50ms のスロットル（最初は即送信、以降は末尾の値を必ず送る）。失敗時はエラー表示し、1000ms 間隔で最大 5 回再送する（新しい変更・保存ボタンでやり直し）。保存ボタンは送信前に保留中の自動保存を取り消し、`currentConfig` 全体を送る。`beforeunload` で保留中の自動保存を送ってからタイマーを止める
- **CONFIG_UPDATED の扱い**: `CONFIG_SET` のブロードキャストは送信元のウィンドウ（設定画面）を除いて送る。設定を書き込むのは設定画面だけなので、設定画面に届く通知は「自分以外による更新（外部更新）」だけで、書き込みの種別の対応づけは不要。外部更新は他コンポーネントと `currentConfig` に反映する。`OverlayPicker` は「未送信の変更がある」または「書き込みが送信中」の間は `setValue` せず、`currentConfig` の overlays もピッカーの現在値を保つ。内容が同じなら DOM を作り直さない。保存ボタンが失敗したときは、取り消した自動保存（未送信だった overlays）を未送信扱いに戻して再送する。`ConfigStore.setAll` は正規化後のオブジェクトを `store.set(object)` で 1 回にまとめて書き込む

### 画像フォールバックロジック

`FaceRenderer.resolveImageUrl()` は以下の優先度で画像を解決する：

1. `${mouth}_${eye}` （完全一致）
2. `${mouth}_open` （目の状態を open にフォールバック）
3. `closed_${eye}` （口の状態を closed にフォールバック）
4. `closed_open` （最終フォールバック、必須）
