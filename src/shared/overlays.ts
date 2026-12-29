import {
  DEFAULT_CONFIG,
  MAX_OVERLAY_ITEMS,
  OVERLAY_BEHIND_CHARACTER_DEFAULT,
  OVERLAY_FOLLOW_SWAY_DEFAULT,
  OVERLAY_PLACEMENT_DEFAULT,
  OVERLAY_PLACEMENT_RANGE,
  CANVAS_MARGIN_VALUES,
} from './constants.js';
import type { CanvasMargin, OverlayItem } from './types.js';

/** 有限の数値なら範囲内に丸めて返し、そうでなければ既定値を返す */
function normalizePlacement(value: unknown, field: 'x' | 'y' | 'scale' | 'rotation'): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return OVERLAY_PLACEMENT_DEFAULT[field];
  const { min, max } = OVERLAY_PLACEMENT_RANGE[field];
  return Math.min(max, Math.max(min, value));
}

/**
 * キャラの後ろのアイテムを先頭に集めた新しい配列を返す（各グループ内の順序は保持）。
 * 描画順は「後ろのアイテム → キャラ → 手前のアイテム」で、この並びが配列の不変条件
 */
export function orderByLayer(items: readonly OverlayItem[]): OverlayItem[] {
  return [
    ...items.filter((item) => item.behindCharacter),
    ...items.filter((item) => !item.behindCharacter),
  ];
}

/**
 * 任意の値を OverlayItem[] に正規化する（main / renderer 共用の純粋関数）。
 * 入力は書き換えず、既知フィールド（id / src / enabled / x / y / scale / rotation / followSway / behindCharacter）だけの新しい配列を返す。
 * 上限枚数の切り詰めは入力順で行い、その後で orderByLayer で並べる（残るアイテムは並べ替えに影響されない）。
 */
export function normalizeOverlays(value: unknown): OverlayItem[] {
  if (!Array.isArray(value)) return [];
  const result: OverlayItem[] = [];
  const usedIds = new Set<string>();
  for (const raw of value) {
    if (result.length >= MAX_OVERLAY_ITEMS) break;
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.src !== 'string' || item.src === '') continue;
    const enabled = typeof item.enabled === 'boolean' ? item.enabled : true;
    let id: string;
    if (typeof item.id === 'string' && item.id !== '' && !usedIds.has(item.id)) {
      id = item.id;
    } else {
      const base = `overlay-${result.length}`;
      id = base;
      for (let n = 1; usedIds.has(id); n++) id = `${base}-${n}`;
    }
    usedIds.add(id);
    result.push({
      id,
      src: item.src,
      enabled,
      x: normalizePlacement(item.x, 'x'),
      y: normalizePlacement(item.y, 'y'),
      scale: normalizePlacement(item.scale, 'scale'),
      rotation: normalizePlacement(item.rotation, 'rotation'),
      followSway: typeof item.followSway === 'boolean' ? item.followSway : OVERLAY_FOLLOW_SWAY_DEFAULT,
      behindCharacter:
        typeof item.behindCharacter === 'boolean' ? item.behindCharacter : OVERLAY_BEHIND_CHARACTER_DEFAULT,
    });
  }
  return orderByLayer(result);
}

export function normalizeOverlaysEnabled(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_CONFIG.overlaysEnabled;
}

/** 表示枠の余白を正規化する（不正値・未設定は 'none'） */
export function normalizeCanvasMargin(value: unknown): CanvasMargin {
  return (CANVAS_MARGIN_VALUES as readonly unknown[]).includes(value)
    ? (value as CanvasMargin)
    : DEFAULT_CONFIG.canvasMargin;
}
