/**
 * src/control/index.ts
 *
 * コントロールUIのエントリーポイント。
 * IPC を通じて設定を読み込み、各コンポーネントに初期値を渡す。
 * ユーザーが保存ボタンを押したとき、変更された設定を IPC 経由でメインプロセスへ送る。
 */

import { ipcClient } from '../renderer/ipcClient';
import type { AppConfig, ImageConfig, OverlayItem } from '../shared/types';
import { DEFAULT_CONFIG } from '../shared/constants';
import { AudioDeviceSelector } from './AudioDeviceSelector';
import { ImagePicker } from './ImagePicker';
import { OverlayPicker } from './OverlayPicker.js';
import { SettingsPanel } from './SettingsPanel';
import { setupTabs } from './tabs';

// ---------- 現在の設定を保持する作業用オブジェクト ----------
let currentConfig: Partial<AppConfig> = {};

// ---------- 装飾アイテムの自動保存 ----------
/** 自動保存のスロットル間隔（ms）。スライダー操作で input が連続するため */
const AUTO_SAVE_THROTTLE_MS = 50;
/** 自動保存が失敗したときの再送間隔（ms） */
const AUTO_SAVE_RETRY_INTERVAL_MS = 1000;
/** 自動保存が連続で失敗したときに再送する上限回数 */
const AUTO_SAVE_MAX_RETRIES = 5;

/** 応答がまだ返っていない書き込み（自動保存・保存ボタン）の数。どれも overlays を含む */
let writesInFlight = 0;
/** アイテムタブに未送信の変更がある（スロットル待ち・失敗後の再送待ち・上限到達で停止中を含む） */
let autoDirty = false;
let throttleTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** 連続した自動保存の失敗回数。成功・新しい変更・保存ボタンで 0 に戻る */
let autoFailures = 0;

/** overlays と overlaysEnabled を比較用の文字列にする（キー順に依存しない） */
function overlaySignature(items: readonly OverlayItem[] | undefined, enabled: boolean | undefined): string {
  const rows = (items ?? []).map(
    (o) => `${o.id}|${o.src}|${o.enabled}|${o.x}|${o.y}|${o.scale}|${o.rotation}|${o.followSway}|${o.behindCharacter}`
  );
  return `${enabled ?? DEFAULT_CONFIG.overlaysEnabled}#${rows.join(';')}`;
}

function clearAutoSaveTimers(): void {
  if (throttleTimer !== null) clearTimeout(throttleTimer);
  if (retryTimer !== null) clearTimeout(retryTimer);
  throttleTimer = null;
  retryTimer = null;
}

function scheduleRetry(): void {
  if (retryTimer !== null) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    // スロットルのクールダウン中なら、その終了時に送られる
    if (autoDirty && throttleTimer === null) {
      flushAutoSave();
      startAutoSaveCooldown();
    }
  }, AUTO_SAVE_RETRY_INTERVAL_MS);
}

function handleAutoSaveFailure(): void {
  autoDirty = true;
  autoFailures++;
  if (autoFailures > AUTO_SAVE_MAX_RETRIES) {
    showStatus('自動保存に失敗しました。再送を止めました（アイテムを操作するか保存ボタンで再試行します）', true);
    return;
  }
  showStatus('自動保存に失敗しました。再送します', true);
  scheduleRetry();
}

/** アイテムタブの現在値（overlays と overlaysEnabled だけ）を送る */
function flushAutoSave(): void {
  if (!autoDirty || !overlayPicker) return;
  autoDirty = false;
  const { overlays, overlaysEnabled } = overlayPicker.getValue();
  writesInFlight++;
  void (async () => {
    try {
      const result = await ipcClient.setConfig({ overlays, overlaysEnabled });
      writesInFlight--;
      if (result.success) {
        autoFailures = 0;
      } else {
        handleAutoSaveFailure();
      }
    } catch (err) {
      console.error('自動保存エラー:', err);
      writesInFlight--;
      handleAutoSaveFailure();
    }
  })();
}

function startAutoSaveCooldown(): void {
  throttleTimer = setTimeout(() => {
    throttleTimer = null;
    // 再送待ち、または上限到達で停止中のときは送らない
    if (autoDirty && retryTimer === null && autoFailures <= AUTO_SAVE_MAX_RETRIES) {
      flushAutoSave();
      startAutoSaveCooldown();
    }
  }, AUTO_SAVE_THROTTLE_MS);
}

/** アイテムタブの変更を自動保存する。先頭は即送り、以降は約 AUTO_SAVE_THROTTLE_MS ごとに末尾の値を必ず送る */
function scheduleAutoSave(): void {
  autoDirty = true;
  autoFailures = 0;
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (throttleTimer !== null) return;
  flushAutoSave();
  startAutoSaveCooldown();
}

/** アイテムタブの値を上書きしてはいけないか（未送信の変更がある、または overlays を含む書き込みが送信中） */
function isOverlayPickerBusy(): boolean {
  return autoDirty || writesInFlight > 0;
}

// ---------- コンポーネントインスタンス ----------
let audioDeviceSelector: AudioDeviceSelector;
let imagePicker: ImagePicker;
let overlayPicker: OverlayPicker | undefined;
let settingsPanel: SettingsPanel;

// ---------- ステータス表示 ----------
let statusTimer: ReturnType<typeof setTimeout> | null = null;
function showStatus(message: string, isError = false): void {
  const statusEl = document.getElementById('status-message');
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.className = 'status-message ' + (isError ? 'status-error' : 'status-success');
  statusEl.style.display = 'block';
  // 3秒後に非表示（前の表示のタイマーは解除して、連続表示で早く消えないようにする）
  if (statusTimer !== null) clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    statusTimer = null;
    statusEl.style.display = 'none';
  }, 3000);
}

// ---------- コンポーネントを DOM に追加 ----------
function mountComponents(initialConfig: AppConfig): void {
  const imagesTab = document.getElementById('tab-images');
  const itemsTab = document.getElementById('tab-items');
  const paramsTab = document.getElementById('tab-params');
  if (!imagesTab || !itemsTab || !paramsTab) {
    console.error('タブパネル（#tab-images / #tab-items / #tab-params）が見つかりません');
    return;
  }

  // 1. マイクデバイス選択（パラメータータブ）
  audioDeviceSelector = new AudioDeviceSelector({
    initialDeviceId: initialConfig.audioDeviceId,
    onChange: (deviceId) => {
      currentConfig.audioDeviceId = deviceId;
    },
  });
  paramsTab.appendChild(audioDeviceSelector.getElement());

  // 2. 画像ピッカー（画像タブ）
  imagePicker = new ImagePicker({
    initialImages: initialConfig.images,
    onChange: (images) => {
      currentConfig.images = { ...currentConfig.images, ...images } as ImageConfig;
    },
  });
  imagesTab.appendChild(imagePicker.getElement());

  // 2.5 装飾アイテムピッカー（アイテムタブ）。images と違いマージせず丸ごと置き換える
  overlayPicker = new OverlayPicker({
    initialOverlays: initialConfig.overlays ?? DEFAULT_CONFIG.overlays,
    initialEnabled: initialConfig.overlaysEnabled ?? DEFAULT_CONFIG.overlaysEnabled,
    // アイテムタブの操作はすべて作業用コピーに反映したうえで即時に自動保存する
    onChange: ({ overlays, overlaysEnabled }) => {
      currentConfig.overlays = overlays;
      currentConfig.overlaysEnabled = overlaysEnabled;
      scheduleAutoSave();
    },
  });
  itemsTab.appendChild(overlayPicker.getElement());

  // 3. 感度・瞬き・揺れ設定パネル（パラメータータブ）
  settingsPanel = new SettingsPanel({
    initialValues: {
      threshold: initialConfig.threshold,
      smoothingTimeConstant: initialConfig.smoothingTimeConstant,
      lipSyncCycleMs: initialConfig.lipSyncCycleMs,
      blinkIntervalBase: initialConfig.blinkIntervalBase,
      swayAmplitudePercent: initialConfig.swayAmplitudePercent,
      swayPeriodMs: initialConfig.swayPeriodMs,
    },
    initialBackgroundColor: initialConfig.backgroundColor,
    initialTransparentBackground: initialConfig.transparentBackground,
    initialCanvasMargin: initialConfig.canvasMargin,
    onChange: (values) => {
      currentConfig.threshold = values.threshold;
      currentConfig.smoothingTimeConstant = values.smoothingTimeConstant;
      currentConfig.lipSyncCycleMs = values.lipSyncCycleMs;
      currentConfig.blinkIntervalBase = values.blinkIntervalBase;
      currentConfig.swayAmplitudePercent = values.swayAmplitudePercent;
      currentConfig.swayPeriodMs = values.swayPeriodMs;
    },
    onTransparentBackgroundChange: (transparent) => {
      currentConfig.transparentBackground = transparent;
    },
    onCanvasMarginChange: (margin) => {
      currentConfig.canvasMargin = margin;
    },
    onBackgroundColorChange: (color) => {
      currentConfig.backgroundColor = color;
    },
  });
  paramsTab.appendChild(settingsPanel.getElement());
}

// ---------- 保存処理 ----------
async function saveConfig(): Promise<void> {
  const saveButton = document.getElementById('save-button') as HTMLButtonElement | null;
  if (saveButton) saveButton.disabled = true;

  // 保留中の自動保存は取り消す（内容は currentConfig に含まれている）。失敗時に戻せるよう未送信だったかを控える
  const hadUnsentOverlays = autoDirty;
  clearAutoSaveTimers();
  autoDirty = false;
  autoFailures = 0;
  if (overlayPicker) {
    const { overlays, overlaysEnabled } = overlayPicker.getValue();
    currentConfig.overlays = overlays;
    currentConfig.overlaysEnabled = overlaysEnabled;
  }

  // 他のウィンドウを通じた設定ではなく自分の書き込みなので、成功時に画面を通知で上書きする必要はない
  writesInFlight++;
  let failed = false;
  try {
    const result = await ipcClient.setConfig(currentConfig);
    if (result.success) {
      showStatus('設定を保存しました');
    } else {
      failed = true;
      showStatus('保存に失敗しました', true);
    }
  } catch (err) {
    failed = true;
    console.error('設定保存エラー:', err);
    showStatus('保存中にエラーが発生しました', true);
  } finally {
    writesInFlight--;
    if (failed && hadUnsentOverlays) {
      // 取り消した自動保存を復帰させ、再送を予約する
      autoDirty = true;
      scheduleRetry();
    }
    if (saveButton) saveButton.disabled = false;
  }
}

/** 外部更新（自分以外による CONFIG_UPDATED）を受けたときの反映 */
function applyConfigUpdate(updatedConfig: AppConfig): void {
  const busy = isOverlayPickerBusy();
  const keptOverlays = busy && overlayPicker ? overlayPicker.getValue() : null;
  currentConfig = { ...updatedConfig };
  if (keptOverlays) {
    // 自分の後続の書き込みが最終値になるため、アイテムタブの現在値を保つ
    currentConfig.overlays = keptOverlays.overlays;
    currentConfig.overlaysEnabled = keptOverlays.overlaysEnabled;
  }
  // 各コンポーネントの表示値を更新
  if (audioDeviceSelector) {
    audioDeviceSelector.setValue(updatedConfig.audioDeviceId);
  }
  if (imagePicker) {
    imagePicker.setValues(updatedConfig.images);
  }
  if (overlayPicker && !keptOverlays) {
    const next = {
      overlays: updatedConfig.overlays ?? DEFAULT_CONFIG.overlays,
      overlaysEnabled: updatedConfig.overlaysEnabled ?? DEFAULT_CONFIG.overlaysEnabled,
    };
    const current = overlayPicker.getValue();
    // 同じ内容なら DOM を作り直さない
    if (
      overlaySignature(next.overlays, next.overlaysEnabled) !==
      overlaySignature(current.overlays, current.overlaysEnabled)
    ) {
      overlayPicker.setValue(next);
    }
  }
  if (settingsPanel) {
    settingsPanel.setValues({
      threshold: updatedConfig.threshold,
      smoothingTimeConstant: updatedConfig.smoothingTimeConstant,
      lipSyncCycleMs: updatedConfig.lipSyncCycleMs,
      blinkIntervalBase: updatedConfig.blinkIntervalBase,
      swayAmplitudePercent: updatedConfig.swayAmplitudePercent,
      swayPeriodMs: updatedConfig.swayPeriodMs,
      backgroundColor: updatedConfig.backgroundColor,
      transparentBackground: updatedConfig.transparentBackground,
      canvasMargin: updatedConfig.canvasMargin,
    });
  }
}

// ---------- メイン処理 ----------
async function main(): Promise<void> {
  // メインプロセスから現在の設定を取得
  let config = await ipcClient.getConfig();

  if (!config) {
    // 設定が未作成の場合はデフォルト値でフォールバック
    console.warn('設定が取得できませんでした。デフォルト値を使用します。');
    config = { images: { closed_open: '', open_open: '' }, ...DEFAULT_CONFIG };
  }

  // 作業用コピーを初期化
  currentConfig = { ...config };

  // コンポーネントをマウント
  mountComponents(config);
  setupTabs();

  // 保存ボタンのイベントリスナー
  const saveButton = document.getElementById('save-button');
  if (saveButton) {
    saveButton.addEventListener('click', () => {
      void saveConfig();
    });
  }

  // プレビュートグルボタンのイベントリスナー
  let previewVisible = true;
  const previewToggleButton = document.getElementById('preview-toggle-button') as HTMLButtonElement | null;
  if (previewToggleButton) {
    previewToggleButton.addEventListener('click', () => {
      void ipcClient.togglePreview();
      previewVisible = !previewVisible;
      previewToggleButton.textContent = previewVisible ? 'プレビューを隠す' : 'プレビューを表示';
    });
  }

  // ウィンドウを閉じるとき、保留中の自動保存があれば送ってからタイマーを止める
  window.addEventListener('beforeunload', () => {
    if (autoDirty) flushAutoSave();
    clearAutoSaveTimers();
  });

  // メインプロセスからの設定更新通知。main は書き込みの送信元（この画面）には送らないため、
  // ここに届くのは自分以外による更新だけ。FIFO での対応づけは不要
  ipcClient.onConfigUpdated((updatedConfig: AppConfig) => {
    applyConfigUpdate(updatedConfig);
  });
}

// DOMContentLoaded 後に起動
document.addEventListener('DOMContentLoaded', () => {
  void main();
});
