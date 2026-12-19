// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_CONFIG } from '../shared/constants';

let mockData: Record<string, unknown> = {};

// electron-storeをclassでモック（vi.fn()はESMでnewできないため）
vi.mock('electron-store', () => {
  class MockStore {
    get(key: string) { return mockData[key]; }
    set(key: string, value: unknown) { mockData[key] = value; }
    get store() { return mockData; }
  }
  return { default: MockStore };
});

import { ConfigStore } from './configStore';

describe('ConfigStore', () => {
  beforeEach(() => {
    mockData = {
      ...DEFAULT_CONFIG,
      images: { 'closed_open': '', 'open_open': '' },
    };
  });

  describe('init()のテスト', () => {
    it('init()を呼ばずにget()するとエラーをスローすること', () => {
      const store = new ConfigStore();
      expect(() => store.get('threshold')).toThrow('ConfigStore not initialized');
    });

    it('init()後は正常にget()できること', () => {
      const store = new ConfigStore();
      store.init();
      expect(() => store.get('threshold')).not.toThrow();
    });
  });

  describe('get() / set()のテスト', () => {
    it('set("threshold", 0.3)後にget("threshold")で0.3が返ること', () => {
      const store = new ConfigStore();
      store.init();
      store.set('threshold', 0.3);
      expect(store.get('threshold')).toBe(0.3);
    });

    it('デフォルト値が正しく取得できること', () => {
      const store = new ConfigStore();
      store.init();
      expect(store.get('threshold')).toBe(DEFAULT_CONFIG.threshold);
      expect(store.get('smoothingTimeConstant')).toBe(DEFAULT_CONFIG.smoothingTimeConstant);
      expect(store.get('pollingInterval')).toBe(DEFAULT_CONFIG.pollingInterval);
    });
  });

  describe('getAll()のテスト', () => {
    it('全設定がAppConfigとして返ること', () => {
      const store = new ConfigStore();
      store.init();
      const all = store.getAll();
      expect(all).toHaveProperty('threshold');
      expect(all).toHaveProperty('smoothingTimeConstant');
      expect(all).toHaveProperty('pollingInterval');
      expect(all).toHaveProperty('blinkIntervalBase');
      expect(all).toHaveProperty('blinkIntervalVariance');
      expect(all).toHaveProperty('blinkTransitionDuration');
      expect(all).toHaveProperty('audioDeviceId');
      expect(all).toHaveProperty('images');
    });

    it('init()を呼ばずにgetAll()するとエラーをスローすること', () => {
      const store = new ConfigStore();
      expect(() => store.getAll()).toThrow('ConfigStore not initialized');
    });
  });

  describe('setAll()のテスト', () => {
    it('部分的な設定更新が正しく動作すること', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ threshold: 0.5, pollingInterval: 100 });
      expect(store.get('threshold')).toBe(0.5);
      expect(store.get('pollingInterval')).toBe(100);
    });

    it('setAll()で更新しない項目はそのまま残ること', () => {
      const store = new ConfigStore();
      store.init();
      const originalSmoothing = store.get('smoothingTimeConstant');
      store.setAll({ threshold: 0.5 });
      expect(store.get('smoothingTimeConstant')).toBe(originalSmoothing);
    });

    it('init()を呼ばずにsetAll()するとエラーをスローすること', () => {
      const store = new ConfigStore();
      expect(() => store.setAll({ threshold: 0.5 })).toThrow('ConfigStore not initialized');
    });
  });

  describe('overlays の正規化', () => {
    it('DEFAULT_CONFIG の既定値が overlaysEnabled=true / overlays=[] であること', () => {
      expect(DEFAULT_CONFIG.overlaysEnabled).toBe(true);
      expect(DEFAULT_CONFIG.overlays).toEqual([]);
    });

    it('キーが欠落していても getAll() は [] と true を返すこと', () => {
      delete mockData.overlays;
      delete mockData.overlaysEnabled;
      const store = new ConfigStore();
      store.init();
      const all = store.getAll();
      expect(all.overlays).toEqual([]);
      expect(all.overlaysEnabled).toBe(true);
    });

    it('保存済みの不正値は getAll() で正規化されること', () => {
      mockData.overlays = [{ src: '/a.png' }, { id: 'x' }, null];
      mockData.overlaysEnabled = 'yes';
      const store = new ConfigStore();
      store.init();
      const all = store.getAll();
      expect(all.overlays).toEqual([{ id: 'overlay-0', src: '/a.png', enabled: true }]);
      expect(all.overlaysEnabled).toBe(true);
    });

    it('setAll({ overlays }) で配列が丸ごと置き換わること（削除が反映される）', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [
        { id: 'a', src: '/a.png', enabled: true },
        { id: 'b', src: '/b.png', enabled: true },
      ] });
      store.setAll({ overlays: [{ id: 'b', src: '/b.png', enabled: true }] });
      expect(store.getAll().overlays).toEqual([{ id: 'b', src: '/b.png', enabled: true }]);
    });

    it('setAll() は不正値を正規化して保存すること', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [{ src: '/a.png' }, { id: 'bad' }] as never, overlaysEnabled: 'x' as never });
      expect(mockData.overlays).toEqual([{ id: 'overlay-0', src: '/a.png', enabled: true }]);
      expect(mockData.overlaysEnabled).toBe(true);
    });

    it('overlays を含まない setAll() は overlays を変更しないこと', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [{ id: 'a', src: '/a.png', enabled: false }], overlaysEnabled: false });
      store.setAll({ threshold: 0.4 });
      expect(store.getAll().overlays).toEqual([{ id: 'a', src: '/a.png', enabled: false }]);
      expect(store.getAll().overlaysEnabled).toBe(false);
    });

    it('DEFAULT_CONFIG.overlays を書き換えないこと', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [{ id: 'a', src: '/a.png', enabled: true }] });
      expect(DEFAULT_CONFIG.overlays).toEqual([]);
    });
  });
});
