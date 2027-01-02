import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StateManager } from './StateManager';
import { DEFAULT_CONFIG } from '../shared/constants';
import type { FaceState } from '../shared/types';

// fillValue / 255 が音量になる（AudioAnalyser.test.ts の計算メモを参照）
const VOICE = 200;
const SILENT = 0;
let fillValue = SILENT;

class MockAudioCtx {
  state = 'running';
  createAnalyser() {
    return {
      fftSize: 256,
      frequencyBinCount: 128,
      smoothingTimeConstant: 0,
      connect: vi.fn(),
      getByteFrequencyData: (arr: Uint8Array) => arr.fill(fillValue),
    };
  }
  createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
  async close() {}
}

const { pollingInterval, lipSyncCycleMs } = DEFAULT_CONFIG;

describe('発話中のマイク切り替え', () => {
  let manager: StateManager;
  let states: FaceState[];
  const mouths = () => states.map((state) => state.mouth);

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', MockAudioCtx);
    fillValue = VOICE;
    states = [];
    manager = new StateManager();
    manager.onFaceStateChange((state) => states.push(state));

    // 口が開いている瞬間まで進める
    await manager.start('mic-a');
    vi.advanceTimersByTime(pollingInterval);
    expect(manager.faceState.mouth).toBe('open');
    states = [];
  });

  afterEach(async () => {
    await manager.stop();
    vi.useRealTimers();
  });

  it('切り替えた時点で、表示側に口が閉じたことが伝わること', async () => {
    await manager.restart('mic-b');

    expect(mouths()).toEqual(['closed']);
    expect(manager.faceState.mouth).toBe('closed');
    expect(manager.speaking).toBe(false);
  });

  it('話し続けていれば、切り替え後も口が動き続けること', async () => {
    await manager.restart('mic-b');
    states = [];

    vi.advanceTimersByTime(pollingInterval + lipSyncCycleMs * 4);

    expect(mouths()).toEqual(['open', 'half', 'closed', 'half', 'open']);
  });

  it('切り替え後に黙っていれば、口は閉じたままであること', async () => {
    fillValue = SILENT;
    await manager.restart('mic-b');
    states = [];

    vi.advanceTimersByTime(1000);

    expect(manager.faceState.mouth).toBe('closed');
    expect(mouths()).toEqual([]);
  });

  it('切り替え先のマイクが開けなくても、口は閉じること', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(new Error('使用中'));

    await expect(manager.restart('mic-b')).rejects.toThrow('使用中');

    expect(manager.faceState.mouth).toBe('closed');
    expect(mouths()).toEqual(['closed']);
  });
});
