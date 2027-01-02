import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StateManager } from './StateManager';
import { DEFAULT_CONFIG } from '../shared/constants';
import type { AppConfig, FaceState } from '../shared/types';

// fillValue / 255 が音量になる（AudioAnalyser.test.ts の計算メモを参照）
let fillValue = 0;
let analyserNode: { smoothingTimeConstant: number };

class MockAudioCtx {
  state = 'running';
  createAnalyser() {
    const node = {
      fftSize: 256,
      frequencyBinCount: 128,
      smoothingTimeConstant: 0,
      connect: vi.fn(),
      getByteFrequencyData: (arr: Uint8Array) => arr.fill(fillValue),
    };
    analyserNode = node;
    return node;
  }
  createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
  async close() {}
}

const config = (extra: Partial<AppConfig> = {}): Partial<AppConfig> => ({ ...DEFAULT_CONFIG, ...extra });
const getUserMedia = () => vi.mocked(navigator.mediaDevices.getUserMedia);

describe('StateManager.applyConfig', () => {
  let manager: StateManager;
  let states: FaceState[];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.stubGlobal('AudioContext', MockAudioCtx);
    getUserMedia().mockClear();
    fillValue = 0;
    states = [];
    manager = new StateManager();
    manager.onFaceStateChange((state) => states.push(state));
  });

  afterEach(async () => {
    await manager.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('起動直後から保存済みの音量閾値を使うこと', async () => {
    fillValue = 100; // volume ≈ 0.39（既定の閾値 0.15 は超え、保存値 0.5 は超えない）
    await manager.applyConfig(config({ threshold: 0.5 }));
    vi.advanceTimersByTime(1000);

    expect(manager.threshold).toBe(0.5);
    expect(manager.speaking).toBe(false);
    expect(states.filter((s) => s.mouth !== 'closed')).toEqual([]);
  });

  it('起動直後から保存済みの口パク速度を使うこと', async () => {
    fillValue = 200;
    await manager.applyConfig(config({ lipSyncCycleMs: 500 }));
    vi.advanceTimersByTime(DEFAULT_CONFIG.pollingInterval);
    expect(manager.faceState.mouth).toBe('open');

    vi.advanceTimersByTime(499);
    expect(manager.faceState.mouth).toBe('open');
    vi.advanceTimersByTime(1);
    expect(manager.faceState.mouth).toBe('half');
  });

  it('起動直後から保存済みの平滑化係数と読み取り間隔を使うこと', async () => {
    fillValue = 200;
    await manager.applyConfig(config({ smoothingTimeConstant: 0.8, pollingInterval: 200 }));
    expect(analyserNode.smoothingTimeConstant).toBe(0.8);

    vi.advanceTimersByTime(199);
    expect(manager.speaking).toBe(false);
    vi.advanceTimersByTime(1);
    expect(manager.speaking).toBe(true);
  });

  it('起動直後から保存済みの瞬き間隔を使うこと', async () => {
    await manager.applyConfig(config({ blinkIntervalBase: 1000, blinkIntervalVariance: 0 }));
    vi.advanceTimersByTime(999);
    expect(manager.faceState.eye).toBe('open');
    vi.advanceTimersByTime(1);
    expect(manager.faceState.eye).toBe('half');
  });

  it('マイクと他の値を同時に変えても両方反映されること', async () => {
    await manager.applyConfig(config());
    await manager.applyConfig(config({ audioDeviceId: 'mic2', threshold: 0.5, smoothingTimeConstant: 0.9 }));

    expect(getUserMedia()).toHaveBeenCalledTimes(2);
    expect(getUserMedia()).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'mic2' } } });
    expect(manager.threshold).toBe(0.5);
    expect(analyserNode.smoothingTimeConstant).toBe(0.9);
  });

  it('マイクが同じなら起動し直さず、値だけ反映すること', async () => {
    await manager.applyConfig(config());
    const node = analyserNode;
    await manager.applyConfig(config({ threshold: 0.4, smoothingTimeConstant: 0.7 }));

    expect(getUserMedia()).toHaveBeenCalledTimes(1);
    expect(analyserNode).toBe(node);
    expect(manager.threshold).toBe(0.4);
    expect(node.smoothingTimeConstant).toBe(0.7);
  });

  it('設定を取得できなかったときは既定値と既定のマイクで起動すること', async () => {
    await manager.applyConfig({});
    expect(getUserMedia()).toHaveBeenCalledWith({ audio: true });
    expect(manager.threshold).toBe(DEFAULT_CONFIG.threshold);
  });

  it('マイクの起動に失敗したら reject し、値の反映は済んでいること', async () => {
    getUserMedia().mockRejectedValueOnce(new Error('denied'));
    await expect(manager.applyConfig(config({ threshold: 0.6 }))).rejects.toThrow('denied');
    expect(manager.threshold).toBe(0.6);

    // 別のマイクを選べば起動できる
    await manager.applyConfig(config({ audioDeviceId: 'mic2', threshold: 0.6 }));
    expect(getUserMedia()).toHaveBeenCalledTimes(2);
  });
});
