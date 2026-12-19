import { ipcMain, BrowserWindow } from 'electron';
import { IPC_EVENTS } from '../shared/ipcEvents.js';
import type { AppConfig, FaceState } from '../shared/types.js';
import type { ConfigStore } from './configStore.js';

export function registerIpcHandlers(
  configStore?: ConfigStore,
  onFaceStateChange?: (state: FaceState) => void,
): void {
  // 設定読み込みハンドラー
  ipcMain.handle(IPC_EVENTS.CONFIG_GET, async (): Promise<AppConfig | null> => {
    if (configStore) {
      return configStore.getAll();
    }
    return null;
  });

  // 設定保存ハンドラー
  ipcMain.handle(IPC_EVENTS.CONFIG_SET, async (event, config: Partial<AppConfig>): Promise<{ success: boolean }> => {
    if (configStore) {
      configStore.setAll(config);
      const updatedConfig = configStore.getAll();
      // 送信元以外の全ウィンドウに設定変更をブロードキャスト（送信元は自分の値を既に表示している）
      BrowserWindow.getAllWindows().forEach(win => {
        if (win.webContents === event.sender) return;
        win.webContents.send(IPC_EVENTS.CONFIG_UPDATED, updatedConfig);
      });
    }
    return { success: true };
  });

  // オーディオデバイス一覧取得ハンドラー
  ipcMain.handle(IPC_EVENTS.AUDIO_DEVICES_GET, async (): Promise<unknown[]> => {
    // レンダラー側の navigator.mediaDevices.enumerateDevices() で取得するため、
    // メインプロセスでは空配列を返す
    return [];
  });

  // 顔状態受信ハンドラー（Electron renderer → main → /api/state 経由で OBS へ）
  ipcMain.on(IPC_EVENTS.FACE_STATE_UPDATED, (_event, state: FaceState) => {
    onFaceStateChange?.(state);
  });
}
