import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import './index';
import { IPC_EVENTS } from '../shared/ipcEvents';
import { DEFAULT_CONFIG } from '../shared/constants';
import type { AppConfig, FaceState } from '../shared/types';

// main() を DOMContentLoaded から動かし、プレビュー画面（Electron モード）の起動経路全体を確かめる。
// main プロセスへ送られる FaceState = OBS に届く口の動き

const FILL = 100; // volume ≈ 0.39

class MockAudioCtx {
  state = 'running';
  createAnalyser() {
    return {
      fftSize: 256,
      frequencyBinCount: 128,
      smoothingTimeConstant: 0,
      connect: vi.fn(),
      getByteFrequencyData: (arr: Uint8Array) => arr.fill(FILL),
    };
  }
  createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
  async close() {}
}

let sent: FaceState[];
let pushConfig: (config: Partial<AppConfig>) => void;

async function boot(saved: Partial<AppConfig> | null): Promise<void> {
  window.electronAPI = {
    invoke: vi.fn(async (channel: string) => (channel === IPC_EVENTS.CONFIG_GET ? saved : undefined)),
    on: vi.fn((channel: string, callback: (...args: unknown[]) => void) => {
      if (channel === IPC_EVENTS.CONFIG_UPDATED) pushConfig = callback;
    }),
    send: vi.fn((channel: string, state: unknown) => {
      if (channel === IPC_EVENTS.FACE_STATE_UPDATED) sent.push(state as FaceState);
    }),
    getPathForFile: () => '',
  };
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await vi.advanceTimersByTimeAsync(0);
}

const mouths = () => sent.map((s) => s.mouth);

describe('プレビュー画面の起動（Electron モード）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', MockAudioCtx);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    document.body.innerHTML = '<canvas id="face-canvas"></canvas>';
    sent = [];
  });

  afterEach(async () => {
    window.dispatchEvent(new Event('beforeunload'));
    await vi.advanceTimersByTimeAsync(0);
    delete (window as Partial<Window>).electronAPI;
    vi.useRealTimers();
  });

  it('保存済みの音量閾値が、保存ボタンを押さなくても起動直後から効くこと', async () => {
    await boot({ ...DEFAULT_CONFIG, threshold: 0.5 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(mouths()).toEqual([]);
  });

  it('保存済みの口パク速度が、保存ボタンを押さなくても起動直後から効くこと', async () => {
    await boot({ ...DEFAULT_CONFIG, lipSyncCycleMs: 500 });
    await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.pollingInterval + 499);
    expect(mouths()).toEqual(['open']);
    await vi.advanceTimersByTimeAsync(1);
    expect(mouths()).toEqual(['open', 'half']);
  });

  it('マイクと閾値を同時に変えたとき、両方が反映されること', async () => {
    await boot({ ...DEFAULT_CONFIG });
    const getUserMedia = vi.mocked(navigator.mediaDevices.getUserMedia);
    getUserMedia.mockClear();

    pushConfig({ ...DEFAULT_CONFIG, audioDeviceId: 'mic2', threshold: 0.5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'mic2' } } });

    sent = [];
    await vi.advanceTimersByTimeAsync(1000);
    expect(mouths()).toEqual([]);
  });

  it('設定を取得できなくても既定値で起動すること', async () => {
    await boot(null);
    await vi.advanceTimersByTimeAsync(DEFAULT_CONFIG.pollingInterval + DEFAULT_CONFIG.lipSyncCycleMs);
    expect(mouths()).toEqual(['open', 'half']);
  });
});
