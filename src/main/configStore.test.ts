// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_CONFIG } from '../shared/constants';

let mockData: Record<string, unknown> = {};
const mockSet = vi.hoisted(() => vi.fn());

// electron-storeをclassでモック（vi.fn()はESMでnewできないため）
vi.mock('electron-store', () => {
  class MockStore {
    get(key: string) { return mockData[key]; }
    set(keyOrObject: string | Record<string, unknown>, value?: unknown) {
      mockSet(keyOrObject, value);
      if (typeof keyOrObject === 'string') mockData[keyOrObject] = value;
      else Object.assign(mockData, keyOrObject);
    }
    get store() { return mockData; }
  }
  return { default: MockStore };
});

import { ConfigStore } from './configStore';

describe('ConfigStore', () => {
  beforeEach(() => {
    mockSet.mockClear();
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

    it('1 回の setAll() で store.set が 1 回だけ呼ばれること', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ threshold: 0.5, pollingInterval: 100, overlaysEnabled: false });
      expect(mockSet).toHaveBeenCalledTimes(1);
      expect(store.get('threshold')).toBe(0.5);
      expect(store.get('pollingInterval')).toBe(100);
      expect(mockData.overlaysEnabled).toBe(false);
    });

    it('空の setAll() では store.set を呼ばないこと', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({});
      expect(mockSet).not.toHaveBeenCalled();
    });

    it('init()を呼ばずにsetAll()するとエラーをスローすること', () => {
      const store = new ConfigStore();
      expect(() => store.setAll({ threshold: 0.5 })).toThrow('ConfigStore not initialized');
    });
  });

  describe('canvasMargin / rotation の補完', () => {
    it('followSway が無い既存データは true が補完され、false は保存・復元されること', () => {
      mockData.overlays = [{ id: 'a', src: '/a.png', enabled: true, x: 10, y: 20, scale: 30, rotation: 0 }];
      const store = new ConfigStore();
      store.init();
      const [item] = store.getAll().overlays;
      expect(item.followSway).toBe(true);
      store.setAll({ overlays: [{ ...item, followSway: false }] });
      expect(store.getAll().overlays[0].followSway).toBe(false);
    });

    it('behindCharacter が無い既存データは false が補完され、true は先頭に並べて保存・復元されること', () => {
      mockData.overlays = [
        { id: 'a', src: '/a.png', enabled: true },
        { id: 'b', src: '/b.png', enabled: true },
      ];
      const store = new ConfigStore();
      store.init();
      const [a, b] = store.getAll().overlays;
      expect([a.behindCharacter, b.behindCharacter]).toEqual([false, false]);
      store.setAll({ overlays: [a, { ...b, behindCharacter: true }] });
      expect(store.getAll().overlays.map((o) => [o.id, o.behindCharacter])).toEqual([
        ['b', true],
        ['a', false],
      ]);
    });

    it('canvasMargin・rotation が無い既存データでも既定値が補完されること', () => {
      delete mockData.canvasMargin;
      mockData.overlays = [{ id: 'a', src: '/a.png', enabled: true, x: 10, y: 20, scale: 30 }];
      const store = new ConfigStore();
      store.init();
      const all = store.getAll();
      expect(all.canvasMargin).toBe('none');
      expect(all.overlays[0].rotation).toBe(0);
    });

    it('getAll は不正な canvasMargin を none にする', () => {
      mockData.canvasMargin = 'huge';
      const store = new ConfigStore();
      store.init();
      expect(store.getAll().canvasMargin).toBe('none');
    });

    it('setAll は canvasMargin を正規化して保存し、含まなければ変更しない', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ canvasMargin: 'wide' });
      expect(mockData.canvasMargin).toBe('wide');
      store.setAll({ canvasMargin: 'bad' as never });
      expect(mockData.canvasMargin).toBe('none');
      store.setAll({ canvasMargin: 'wide' });
      store.setAll({ threshold: 0.4 });
      expect(mockData.canvasMargin).toBe('wide');
    });

    it('setAll は rotation を丸めて保存する', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [{ id: 'a', src: '/a.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 999, followSway: true, behindCharacter: false }] });
      expect(store.getAll().overlays[0].rotation).toBe(180);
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
      expect(all.overlays).toEqual([{ id: 'overlay-0', src: '/a.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }]);
      expect(all.overlaysEnabled).toBe(true);
    });

    it('setAll({ overlays }) で配列が丸ごと置き換わること（削除が反映される）', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [
        { id: 'a', src: '/a.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
        { id: 'b', src: '/b.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
      ] });
      store.setAll({ overlays: [{ id: 'b', src: '/b.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }] });
      expect(store.getAll().overlays).toEqual([{ id: 'b', src: '/b.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }]);
    });

    it('setAll() は不正値を正規化して保存すること', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [{ src: '/a.png' }, { id: 'bad' }] as never, overlaysEnabled: 'x' as never });
      expect(mockData.overlays).toEqual([{ id: 'overlay-0', src: '/a.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }]);
      expect(mockData.overlaysEnabled).toBe(true);
    });

    it('overlays を含まない setAll() は overlays を変更しないこと', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [{ id: 'a', src: '/a.png', enabled: false, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }], overlaysEnabled: false });
      store.setAll({ threshold: 0.4 });
      expect(store.getAll().overlays).toEqual([{ id: 'a', src: '/a.png', enabled: false, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }]);
      expect(store.getAll().overlaysEnabled).toBe(false);
    });

    it('DEFAULT_CONFIG.overlays を書き換えないこと', () => {
      const store = new ConfigStore();
      store.init();
      store.setAll({ overlays: [{ id: 'a', src: '/a.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }] });
      expect(DEFAULT_CONFIG.overlays).toEqual([]);
    });
  });
});
