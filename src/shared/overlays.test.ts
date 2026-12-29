import { describe, it, expect } from 'vitest';
import { normalizeCanvasMargin, normalizeOverlays, normalizeOverlaysEnabled } from './overlays.js';
import { DEFAULT_CONFIG, MAX_OVERLAY_ITEMS, OVERLAY_PLACEMENT_DEFAULT, OVERLAY_PLACEMENT_RANGE } from './constants.js';

describe('normalizeOverlays', () => {
  it.each([undefined, null, 'x', 1, {}, true])('非配列 %s は [] になること', (v) => {
    expect(normalizeOverlays(v)).toEqual([]);
  });

  it('正常な要素はそのまま返ること', () => {
    expect(normalizeOverlays([{ id: 'a', src: '/x.png', enabled: false }])).toEqual([
      { id: 'a', src: '/x.png', enabled: false, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
    ]);
  });

  it('オブジェクトでない要素・src 不正の要素は破棄されること', () => {
    const result = normalizeOverlays([
      null, 1, 'str', [], { id: 'a' }, { id: 'b', src: '' }, { id: 'c', src: 5 },
      { id: 'ok', src: '/ok.png', enabled: true },
    ]);
    expect(result).toEqual([{ id: 'ok', src: '/ok.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }]);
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
    expect(Object.keys(result[0]).sort()).toEqual(['behindCharacter', 'enabled', 'followSway', 'id', 'rotation', 'scale', 'src', 'x', 'y']);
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

describe('normalizeOverlays の配置 (x / y / scale)', () => {
  const one = (extra: Record<string, unknown>) =>
    normalizeOverlays([{ id: 'a', src: '/a.png', ...extra }])[0];

  it('x / y / scale が無ければ既定値で補完されること', () => {
    const r = one({});
    expect({ x: r.x, y: r.y, scale: r.scale, rotation: r.rotation }).toEqual(OVERLAY_PLACEMENT_DEFAULT);
  });

  it.each([NaN, Infinity, -Infinity, '10', null, undefined, {}, true])('非数 %s は既定値になること', (v) => {
    const r = one({ x: v, y: v, scale: v });
    expect({ x: r.x, y: r.y, scale: r.scale, rotation: r.rotation }).toEqual(OVERLAY_PLACEMENT_DEFAULT);
  });

  it('範囲外は範囲内に丸められること', () => {
    const lo = one({ x: -1000, y: -1000, scale: 0, rotation: 0 });
    expect([lo.x, lo.y, lo.scale]).toEqual([
      OVERLAY_PLACEMENT_RANGE.x.min, OVERLAY_PLACEMENT_RANGE.y.min, OVERLAY_PLACEMENT_RANGE.scale.min,
    ]);
    const hi = one({ x: 1000, y: 1000, scale: 1000, rotation: 0 });
    expect([hi.x, hi.y, hi.scale]).toEqual([
      OVERLAY_PLACEMENT_RANGE.x.max, OVERLAY_PLACEMENT_RANGE.y.max, OVERLAY_PLACEMENT_RANGE.scale.max,
    ]);
  });

  it('範囲内の正常値は保持されること（境界値含む）', () => {
    const r = one({ x: 12.5, y: -50, scale: 300, rotation: 0 });
    expect([r.x, r.y, r.scale]).toEqual([12.5, -50, 300]);
  });

  it('入力を書き換えないこと', () => {
    const input = [{ id: 'a', src: '/a.png', enabled: true, x: 999 }];
    normalizeOverlays(input);
    expect(input[0]).toEqual({ id: 'a', src: '/a.png', enabled: true, x: 999 });
  });
});

describe('normalizeOverlays の rotation', () => {
  const one = (extra: Record<string, unknown>) => normalizeOverlays([{ id: 'a', src: '/a.png', ...extra }])[0];

  it('rotation が無ければ 0 になること', () => {
    expect(one({}).rotation).toBe(0);
    expect(OVERLAY_PLACEMENT_DEFAULT.rotation).toBe(0);
  });

  it.each([NaN, Infinity, '30', null, undefined, {}, true])('非数 %s は 0 になること', (v) => {
    expect(one({ rotation: v }).rotation).toBe(0);
  });

  it('範囲外は -180〜180 に丸められ、範囲内は保持されること', () => {
    expect(one({ rotation: -999 }).rotation).toBe(OVERLAY_PLACEMENT_RANGE.rotation.min);
    expect(one({ rotation: 999 }).rotation).toBe(OVERLAY_PLACEMENT_RANGE.rotation.max);
    expect(OVERLAY_PLACEMENT_RANGE.rotation).toEqual({ min: -180, max: 180, step: 1 });
    expect(one({ rotation: 45 }).rotation).toBe(45);
    expect(one({ rotation: -180 }).rotation).toBe(-180);
  });
});

describe('normalizeCanvasMargin', () => {
  it('none / wide はそのまま返ること', () => {
    expect(normalizeCanvasMargin('none')).toBe('none');
    expect(normalizeCanvasMargin('wide')).toBe('wide');
  });

  it.each([undefined, null, '', 'narrow', 'WIDE', 1, true, {}])('不正値・未設定 %s は none になること', (v) => {
    expect(normalizeCanvasMargin(v)).toBe('none');
    expect(DEFAULT_CONFIG.canvasMargin).toBe('none');
  });
});

describe('normalizeOverlays の followSway', () => {
  const one = (extra: Record<string, unknown>) => normalizeOverlays([{ id: 'a', src: '/a.png', ...extra }])[0];

  it('followSway が無ければ true になること', () => {
    expect(one({}).followSway).toBe(true);
  });

  it.each([undefined, null, 0, 1, '', 'false', {}])('boolean でない %s は true になること', (v) => {
    expect(one({ followSway: v }).followSway).toBe(true);
  });

  it('boolean はそのまま保持されること', () => {
    expect(one({ followSway: false }).followSway).toBe(false);
    expect(one({ followSway: true }).followSway).toBe(true);
  });
});

describe('normalizeOverlays の behindCharacter', () => {
  const raw = (id: string, behindCharacter?: unknown) => ({ id, src: `/${id}.png`, behindCharacter });
  const idsOf = (v: unknown) => normalizeOverlays(v).map((o) => o.id);

  it.each([undefined, null, 0, 1, '', 'true', {}])('boolean でない %s は false になること', (v) => {
    expect(normalizeOverlays([raw('a', v)])[0].behindCharacter).toBe(false);
  });

  it('boolean はそのまま保持されること', () => {
    expect(normalizeOverlays([raw('a', true)])[0].behindCharacter).toBe(true);
    expect(normalizeOverlays([raw('a', false)])[0].behindCharacter).toBe(false);
  });

  it('混在した配列は behind が先頭に並び、各グループ内の順序は保たれること', () => {
    const input = [raw('f1'), raw('b1', true), raw('f2', false), raw('b2', true)];
    const snapshot = structuredClone(input);
    expect(idsOf(input)).toEqual(['b1', 'b2', 'f1', 'f2']);
    expect(input).toEqual(snapshot);
  });

  it('上限の切り詰めは入力順で行い、その後で並べ替えること', () => {
    const input = [
      ...Array.from({ length: MAX_OVERLAY_ITEMS }, (_, i) => raw(`f${i}`)),
      raw('over', true),
    ];
    const result = idsOf(input);
    expect(result).toHaveLength(MAX_OVERLAY_ITEMS);
    expect(result).not.toContain('over');
  });
});
