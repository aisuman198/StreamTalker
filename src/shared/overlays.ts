import {
  DEFAULT_CONFIG,
  MAX_OVERLAY_ITEMS,
  OVERLAY_PLACEMENT_DEFAULT,
  OVERLAY_PLACEMENT_RANGE,
} from './constants.js';
import type { OverlayItem } from './types.js';

/** 有限の数値なら範囲内に丸めて返し、そうでなければ既定値を返す */
function normalizePlacement(value: unknown, field: 'x' | 'y' | 'scale'): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return OVERLAY_PLACEMENT_DEFAULT[field];
  const { min, max } = OVERLAY_PLACEMENT_RANGE[field];
  return Math.min(max, Math.max(min, value));
}

/**
 * 任意の値を OverlayItem[] に正規化する（main / renderer 共用の純粋関数）。
 * 入力は書き換えず、既知フィールド（id / src / enabled / x / y / scale）だけの新しい配列を返す。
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
    });
  }
  return result;
}

export function normalizeOverlaysEnabled(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_CONFIG.overlaysEnabled;
}
