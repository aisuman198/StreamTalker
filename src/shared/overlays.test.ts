import { describe, it, expect } from 'vitest';
import { normalizeOverlays, normalizeOverlaysEnabled } from './overlays.js';
import { DEFAULT_CONFIG, MAX_OVERLAY_ITEMS } from './constants.js';

describe('normalizeOverlays', () => {
  it.each([undefined, null, 'x', 1, {}, true])('非配列 %s は [] になること', (v) => {
    expect(normalizeOverlays(v)).toEqual([]);
  });

  it('正常な要素はそのまま返ること', () => {
    expect(normalizeOverlays([{ id: 'a', src: '/x.png', enabled: false }])).toEqual([
      { id: 'a', src: '/x.png', enabled: false },
    ]);
  });

  it('オブジェクトでない要素・src 不正の要素は破棄されること', () => {
    const result = normalizeOverlays([
      null, 1, 'str', [], { id: 'a' }, { id: 'b', src: '' }, { id: 'c', src: 5 },
      { id: 'ok', src: '/ok.png', enabled: true },
    ]);
    expect(result).toEqual([{ id: 'ok', src: '/ok.png', enabled: true }]);
  });

  it('enabled が boolean でなければ true になること', () => {
    const result = normalizeOverlays([
      { id: 'a', src: '/a.png' },
      { id: 'b', src: '/b.png', enabled: 'no' },
      { id: 'c', src: '/c.png', enabled: false },
    ]);
    expect(result.map((r) => r.enabled)).toEqual([true, true, false]);
  });

  it('id が無い・空・重複なら一意な overlay-<index> になること', () => {
    const result = normalizeOverlays([
      { src: '/a.png' },
      { id: '', src: '/b.png' },
      { id: 'dup', src: '/c.png' },
      { id: 'dup', src: '/d.png' },
      { id: 5, src: '/e.png' },
    ]);
    expect(result.map((r) => r.id)).toEqual(['overlay-0', 'overlay-1', 'dup', 'overlay-3', 'overlay-4']);
    expect(new Set(result.map((r) => r.id)).size).toBe(result.length);
  });

  it('生成 ID が既存 ID と衝突しても一意になること', () => {
    const result = normalizeOverlays([
      { id: 'overlay-1', src: '/a.png' },
      { src: '/b.png' },
      { src: '/c.png' },
    ]);
    expect(new Set(result.map((r) => r.id)).size).toBe(3);
    expect(result[0].id).toBe('overlay-1');
  });

  it('上限超過は先頭から MAX_OVERLAY_ITEMS 件になること', () => {
    const input = Array.from({ length: MAX_OVERLAY_ITEMS + 1 }, (_, i) => ({
      id: `i${i}`, src: `/${i}.png`, enabled: true,
    }));
    const result = normalizeOverlays(input);
    expect(result).toHaveLength(10);
    expect(result[9].id).toBe('i9');
  });

  it('未知フィールドは破棄されること', () => {
    const result = normalizeOverlays([{ id: 'a', src: '/a.png', enabled: true, x: 1, name: 'n' }]);
    expect(Object.keys(result[0]).sort()).toEqual(['enabled', 'id', 'src']);
  });

  it('入力を書き換えず新しいオブジェクトを返すこと', () => {
    const item = { src: '/a.png', extra: 1 };
    const input = [item];
    const snapshot = JSON.stringify(input);
    const result = normalizeOverlays(input);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(result).not.toBe(input);
    expect(result[0]).not.toBe(item);
  });

  it('DEFAULT_CONFIG.overlays を渡しても共有配列とは別の配列が返ること', () => {
    expect(normalizeOverlays(DEFAULT_CONFIG.overlays)).not.toBe(DEFAULT_CONFIG.overlays);
  });
});

describe('normalizeOverlaysEnabled', () => {
  it('boolean はそのまま返ること', () => {
    expect(normalizeOverlaysEnabled(true)).toBe(true);
    expect(normalizeOverlaysEnabled(false)).toBe(false);
  });

  it.each([undefined, null, 'false', 0, 1, {}])('%s は既定値になること', (v) => {
    expect(normalizeOverlaysEnabled(v)).toBe(DEFAULT_CONFIG.overlaysEnabled);
  });
});
