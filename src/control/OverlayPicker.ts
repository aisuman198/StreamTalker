/**
 * OverlayPicker
 *
 * アバターに重ねる装飾アイテム（透過 PNG）の管理 UI。
 * 追加・削除・個別 ON/OFF・並べ替え（上へ/下へ）・全体 ON/OFF を提供する。
 * 一覧には「キャラクター本体」の行が 1 つ入り、その行より上のアイテムはキャラの後ろに描かれる。
 * サムネイルは CSP の都合上 /api/image ではなく file:// で表示する（ImagePicker と同方式）。
 */

import type { OverlayItem } from '../shared/types.js';
import {
  DEFAULT_CONFIG,
  MAX_OVERLAY_ITEMS,
  OVERLAY_BEHIND_CHARACTER_DEFAULT,
  OVERLAY_FOLLOW_SWAY_DEFAULT,
  OVERLAY_PLACEMENT_DEFAULT,
  OVERLAY_PLACEMENT_RANGE,
} from '../shared/constants.js';
import { orderByLayer } from '../shared/overlays.js';
import { toFileUrl } from '../shared/pathUtils.js';

export interface OverlayPickerValue {
  overlays: OverlayItem[];
  overlaysEnabled: boolean;
}

export interface OverlayPickerOptions {
  /**
   * 変更（追加・削除・並べ替え・個別 ON/OFF・全体トグル・x / y / scale / rotation / followSway・リセット）のコールバック。
   * 常に完全な新しい配列を渡す。自動保存する想定
   */
  onChange: (value: OverlayPickerValue) => void;
  initialOverlays?: readonly OverlayItem[];
  /** 既定 DEFAULT_CONFIG.overlaysEnabled */
  initialEnabled?: boolean;
  /** テスト用。既定 () => crypto.randomUUID() */
  createId?: () => string;
  /** テスト用。既定 window.electronAPI?.getPathForFile(file) ?? '' */
  getPathForFile?: (file: File) => string;
}

/**
 * 追加を許可する拡張子。src/main/server.ts の IMAGE_EXTENSIONS（/api/image が許可する拡張子）と
 * 揃える必要がある。server.ts 側を変更したらここも更新すること（対象外は 403 で表示されない）。
 */
const SUPPORTED_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'];

type FocusKind = 'enabled' | 'placement' | 'up' | 'down' | 'remove';

type PlacementKey = 'x' | 'y' | 'scale' | 'rotation';

const PLACEMENT_FIELDS: readonly { key: PlacementKey; label: string }[] = [
  { key: 'x', label: '横位置' },
  { key: 'y', label: '縦位置' },
  { key: 'scale', label: '大きさ' },
  { key: 'rotation', label: '回転' },
];

const PLACEMENT_UNITS: Record<PlacementKey, string> = { x: '%', y: '%', scale: '%', rotation: '°' };

/** 値を step に丸めて範囲内に収める */
function clampPlacement(key: PlacementKey, raw: number): number {
  const { min, max, step } = OVERLAY_PLACEMENT_RANGE[key];
  const stepped = Math.round(raw / step) * step;
  return Math.min(max, Math.max(min, stepped));
}

interface FocusTarget {
  /** null はキャラクター本体の行 */
  id: string | null;
  kind: FocusKind;
  /** kind のボタンが disabled になった場合の代替 */
  fallback?: FocusKind;
}

function hasSupportedExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function copyItems(items: readonly OverlayItem[]): OverlayItem[] {
  return items.map((item) => ({ ...item }));
}

function fileNameOf(src: string): string {
  const parts = src.split(/[\\/]/);
  return parts[parts.length - 1] ?? src;
}

export class OverlayPicker {
  private container: HTMLDivElement;
  private onChange: (value: OverlayPickerValue) => void;
  private createId: () => string;
  private getPathForFile: (file: File) => string;

  private overlays: OverlayItem[];
  private overlaysEnabled: boolean;
  /** 配置の調整 UI を開いている行の id（UI 内部の状態。保存しない） */
  private openId: string | null = null;
  /** 直近の追加で上限により追加できなかった枚数 */
  private skippedCount = 0;
  /** 直近の追加で対応外の形式のため追加しなかった枚数 */
  private unsupportedCount = 0;

  private toggle: HTMLInputElement;
  private fileInput: HTMLInputElement;
  private list: HTMLDivElement;
  private limitNote: HTMLParagraphElement;

  constructor(options: OverlayPickerOptions) {
    this.onChange = options.onChange;
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.getPathForFile =
      options.getPathForFile ?? ((file: File) => window.electronAPI?.getPathForFile(file) ?? '');
    this.overlays = orderByLayer(
      copyItems(options.initialOverlays ?? DEFAULT_CONFIG.overlays).slice(0, MAX_OVERLAY_ITEMS)
    );
    this.overlaysEnabled = options.initialEnabled ?? DEFAULT_CONFIG.overlaysEnabled;

    this.container = document.createElement('div');
    this.container.className = 'overlay-picker';

    const title = document.createElement('h3');
    title.className = 'section-title';
    title.textContent = '装飾アイテム';
    this.container.appendChild(title);

    // 全体トグル
    const toggleRow = document.createElement('label');
    toggleRow.className = 'overlay-toggle-row';
    toggleRow.htmlFor = 'toggle-overlays-enabled';
    this.toggle = document.createElement('input');
    this.toggle.type = 'checkbox';
    this.toggle.id = 'toggle-overlays-enabled';
    this.toggle.checked = this.overlaysEnabled;
    this.toggle.addEventListener('change', () => this.setAllEnabled(this.toggle.checked));
    const toggleText = document.createElement('span');
    toggleText.textContent = 'アイテムを表示する';
    toggleRow.appendChild(this.toggle);
    toggleRow.appendChild(toggleText);
    this.container.appendChild(toggleRow);

    const description = document.createElement('p');
    description.className = 'overlay-description';
    description.textContent =
      '透過 PNG を追加し、『配置』で位置と大きさを調整します。変更はすぐに反映・保存されます。下にあるものほど手前に表示されます。「キャラクター本体」より上のアイテムはキャラの後ろになります';
    this.container.appendChild(description);

    // 追加用 file input
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.id = 'overlay-file-input';
    this.fileInput.className = 'file-input';
    this.fileInput.accept = SUPPORTED_EXTENSIONS.join(',');
    this.fileInput.multiple = true;
    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files ?? []);
      this.addFiles(files);
      this.fileInput.value = '';
    });
    this.container.appendChild(this.fileInput);

    this.limitNote = document.createElement('p');
    this.limitNote.className = 'overlay-limit-note';
    this.container.appendChild(this.limitNote);

    this.list = document.createElement('div');
    this.list.className = 'overlay-list';
    this.container.appendChild(this.list);

    this.render();
  }

  getElement(): HTMLDivElement {
    return this.container;
  }

  getValue(): OverlayPickerValue {
    return { overlays: copyItems(this.overlays), overlaysEnabled: this.overlaysEnabled };
  }

  /** 外部から値をセット（onChange は呼ばない） */
  setValue(value: Partial<OverlayPickerValue>): void {
    if (value.overlays !== undefined) {
      this.overlays = orderByLayer(copyItems(value.overlays).slice(0, MAX_OVERLAY_ITEMS));
      this.skippedCount = 0;
      this.unsupportedCount = 0;
      if (this.openId !== null && !this.overlays.some((item) => item.id === this.openId)) {
        this.openId = null;
      }
    }
    if (value.overlaysEnabled !== undefined) {
      this.overlaysEnabled = value.overlaysEnabled;
    }
    this.render();
  }

  // ---------- private ----------

  private addFiles(files: File[]): void {
    const added: OverlayItem[] = [];
    let skipped = 0;
    let unsupported = 0;
    for (const file of files) {
      const path = this.getPathForFile(file);
      if (!path) continue;
      if (!hasSupportedExtension(file.name || path)) {
        unsupported++;
        continue;
      }
      if (this.overlays.length + added.length >= MAX_OVERLAY_ITEMS) {
        skipped++;
        continue;
      }
      added.push({
        id: this.createId(),
        src: path,
        enabled: true,
        ...OVERLAY_PLACEMENT_DEFAULT,
        followSway: OVERLAY_FOLLOW_SWAY_DEFAULT,
        behindCharacter: OVERLAY_BEHIND_CHARACTER_DEFAULT,
      });
    }
    this.skippedCount = skipped;
    this.unsupportedCount = unsupported;
    if (added.length === 0 && skipped === 0 && unsupported === 0) return;
    this.overlays = [...this.overlays, ...added];
    this.render();
    if (added.length > 0 || skipped > 0) this.notifyChange();
  }

  private remove(id: string): void {
    const index = this.overlays.findIndex((item) => item.id === id);
    const neighbor = this.overlays[index + 1] ?? this.overlays[index - 1];
    this.overlays = this.overlays.filter((item) => item.id !== id);
    if (this.openId === id) this.openId = null;
    this.skippedCount = 0;
    this.unsupportedCount = 0;
    this.render(neighbor ? { id: neighbor.id, kind: 'remove' } : undefined, true);
    this.notifyChange();
  }

  private setItemEnabled(id: string, enabled: boolean): void {
    this.overlays = this.overlays.map((item) => (item.id === id ? { ...item, enabled } : item));
    this.render({ id, kind: 'enabled' });
    this.notifyChange();
  }

  private togglePlacement(id: string): void {
    this.openId = this.openId === id ? null : id;
    this.render({ id, kind: 'placement' });
  }

  private findRow(id: string): HTMLElement | undefined {
    return Array.from(this.list.querySelectorAll<HTMLElement>('.overlay-item')).find(
      (el) => el.dataset.id === id
    );
  }

  /** 配置値を更新する。リストは作り直さず、該当行の DOM だけをその場で更新する */
  private setPlacement(id: string, patch: Partial<Pick<OverlayItem, PlacementKey | 'followSway'>>): void {
    this.overlays = this.overlays.map((item) => (item.id === id ? { ...item, ...patch } : item));
    this.syncPlacementDom(id);
    this.notifyChange();
  }

  private syncPlacementDom(id: string): void {
    const item = this.overlays.find((o) => o.id === id);
    const row = this.findRow(id);
    if (!item || !row) return;
    for (const { key } of PLACEMENT_FIELDS) {
      const range = row.querySelector<HTMLInputElement>(`.overlay-range[data-field="${key}"]`);
      const number = row.querySelector<HTMLInputElement>(`.overlay-number[data-field="${key}"]`);
      if (range && range.value !== String(item[key])) range.value = String(item[key]);
      if (number && number.value !== String(item[key])) number.value = String(item[key]);
    }
    const followSway = row.querySelector<HTMLInputElement>('.overlay-follow-sway');
    if (followSway) followSway.checked = item.followSway;
  }

  /** キャラの後ろのアイテム数。一覧上のキャラの行の位置でもある */
  private behindCount(): number {
    return this.overlays.filter((item) => item.behindCharacter).length;
  }

  /** 一覧（キャラの行を含む）で 1 つ上/下の行と入れ替える */
  private move(id: string, delta: -1 | 1): void {
    const index = this.overlays.findIndex((item) => item.id === id);
    if (index < 0) return;
    const behind = this.behindCount();
    // 入れ替え相手がキャラの行なら、配列内の位置は変えずに前後だけを切り替える
    const crossesCharacter = delta === 1 ? index === behind - 1 : index === behind;
    const next = copyItems(this.overlays);
    if (crossesCharacter) {
      next[index].behindCharacter = !next[index].behindCharacter;
    } else {
      const target = index + delta;
      if (target < 0 || target >= next.length) return;
      [next[index], next[target]] = [next[target], next[index]];
    }
    this.commitMove(next, id, delta);
  }

  /** キャラの行を 1 つ上/下へ動かす（越えたアイテムの前後が切り替わる。配列順は変わらない） */
  private moveCharacter(delta: -1 | 1): void {
    const behind = this.behindCount();
    const index = delta === 1 ? behind : behind - 1;
    if (index < 0 || index >= this.overlays.length) return;
    const next = copyItems(this.overlays);
    next[index].behindCharacter = delta === 1;
    this.commitMove(next, null, delta);
  }

  private commitMove(next: OverlayItem[], id: string | null, delta: -1 | 1): void {
    this.overlays = next;
    this.render(
      delta === 1 ? { id, kind: 'down', fallback: 'up' } : { id, kind: 'up', fallback: 'down' }
    );
    this.notifyChange();
  }

  private setAllEnabled(enabled: boolean): void {
    this.overlaysEnabled = enabled;
    this.render();
    this.notifyChange();
  }

  private render(focus?: FocusTarget, focusFileInputIfNone = false): void {
    this.toggle.checked = this.overlaysEnabled;
    this.list.classList.toggle('is-disabled', !this.overlaysEnabled);

    const atLimit = this.overlays.length >= MAX_OVERLAY_ITEMS;
    this.fileInput.disabled = atLimit;
    const notes: string[] = [];
    if (atLimit) notes.push(`上限（${MAX_OVERLAY_ITEMS} 枚）に達しています`);
    if (this.skippedCount > 0) {
      notes.push(`上限を超えた ${this.skippedCount} 枚は追加しませんでした`);
    }
    if (this.unsupportedCount > 0) {
      notes.push(`対応していない形式のため ${this.unsupportedCount} 枚は追加しませんでした`);
    }
    this.limitNote.textContent = notes.join('。');
    this.limitNote.style.display = notes.length > 0 ? 'block' : 'none';

    this.list.replaceChildren();
    const behind = this.behindCount();
    // キャラの行を含めた一覧上の末尾の位置
    const last = this.overlays.length;
    this.overlays.forEach((item, index) => {
      const position = index < behind ? index : index + 1;
      this.list.appendChild(this.buildRow(item, position === 0, position === last));
    });
    const characterRow = this.buildCharacterRow(behind === 0, behind === last);
    this.list.insertBefore(characterRow, this.list.children[behind] ?? null);

    if (focus) {
      this.restoreFocus(focus);
    } else if (focusFileInputIfNone && this.overlays.length === 0) {
      this.fileInput.focus();
    }
  }

  /** 作り直した行の同じ id・同じ種類のコントロールにフォーカスを戻す */
  private restoreFocus(target: FocusTarget): void {
    const row =
      target.id === null
        ? this.list.querySelector<HTMLElement>('.overlay-character-row')
        : this.findRow(target.id);
    if (!row) return;
    const find = (kind: FocusKind): HTMLInputElement | HTMLButtonElement | null =>
      row.querySelector<HTMLInputElement | HTMLButtonElement>(
        { enabled: '.overlay-enabled', placement: '.overlay-placement-toggle', up: '.overlay-move-up', down: '.overlay-move-down', remove: '.overlay-remove' }[kind]
      );
    let el = find(target.kind);
    if (el?.disabled && target.fallback) el = find(target.fallback);
    el?.focus();
  }

  private buildRow(item: OverlayItem, isFirst: boolean, isLast: boolean): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'overlay-item';
    row.dataset.id = item.id;

    const thumb = document.createElement('img');
    thumb.className = 'overlay-thumb';
    thumb.alt = fileNameOf(item.src);
    thumb.src = toFileUrl(item.src);

    const name = document.createElement('span');
    name.className = 'overlay-name';
    name.textContent = fileNameOf(item.src);
    name.title = item.src;

    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.className = 'overlay-enabled';
    enabled.checked = item.enabled;
    enabled.title = '表示する';
    enabled.addEventListener('change', () => this.setItemEnabled(item.id, enabled.checked));

    const isOpen = this.openId === item.id;
    const placementToggle = this.buildButton(
      'overlay-placement-toggle',
      '配置',
      isOpen ? '配置を閉じる' : '配置を調整する',
      false,
      () => this.togglePlacement(item.id)
    );
    placementToggle.setAttribute('aria-expanded', String(isOpen));
    placementToggle.setAttribute('aria-label', '配置');

    const up = this.buildButton('overlay-move-up', '↑', '上へ', isFirst, () =>
      this.move(item.id, -1)
    );
    const down = this.buildButton('overlay-move-down', '↓', '下へ', isLast, () =>
      this.move(item.id, 1)
    );
    const remove = this.buildButton('overlay-remove', '✕', '削除', false, () =>
      this.remove(item.id)
    );

    row.append(thumb, name, enabled, placementToggle, up, down, remove);
    if (isOpen) row.appendChild(this.buildPlacement(item));
    return row;
  }

  private buildCharacterRow(isFirst: boolean, isLast: boolean): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'overlay-character-row';

    const icon = document.createElement('span');
    icon.className = 'overlay-character-icon';
    icon.setAttribute('aria-hidden', 'true');

    const name = document.createElement('span');
    name.className = 'overlay-character-name';
    name.textContent = 'キャラクター本体';

    const up = this.buildButton('overlay-move-up', '↑', 'キャラクター本体を上へ', isFirst, () =>
      this.moveCharacter(-1)
    );
    const down = this.buildButton('overlay-move-down', '↓', 'キャラクター本体を下へ', isLast, () =>
      this.moveCharacter(1)
    );

    row.append(icon, name, up, down);
    return row;
  }

  private buildPlacement(item: OverlayItem): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'overlay-placement';

    for (const { key, label } of PLACEMENT_FIELDS) {
      const { min, max, step } = OVERLAY_PLACEMENT_RANGE[key];
      const line = document.createElement('div');
      line.className = 'overlay-placement-row';

      const text = document.createElement('span');
      text.className = 'overlay-placement-label';
      text.textContent = label;

      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'overlay-range range-slider';
      range.dataset.field = key;
      range.min = String(min);
      range.max = String(max);
      range.step = String(step);
      range.value = String(item[key]);
      range.setAttribute('aria-label', label);
      range.addEventListener('input', () => {
        const value = Number(range.value);
        if (Number.isFinite(value)) this.setPlacement(item.id, { [key]: clampPlacement(key, value) });
      });

      const number = document.createElement('input');
      number.type = 'number';
      number.className = 'overlay-number';
      number.dataset.field = key;
      number.min = String(min);
      number.max = String(max);
      number.step = String(step);
      number.value = String(item[key]);
      number.setAttribute('aria-label', `${label}（数値）`);
      number.addEventListener('change', () => {
        const current = this.overlays.find((o) => o.id === item.id);
        if (!current) return;
        const raw = number.value.trim() === '' ? NaN : Number(number.value);
        // 空・非数は現在値に戻す。範囲外は範囲内に丸める
        const value = Number.isFinite(raw) ? clampPlacement(key, raw) : current[key];
        if (value === current[key]) {
          number.value = String(value);
          return;
        }
        this.setPlacement(item.id, { [key]: value });
        number.value = String(value);
      });

      const unit = document.createElement('span');
      unit.className = 'overlay-placement-unit';
      unit.textContent = PLACEMENT_UNITS[key];

      line.append(text, range, number, unit);
      panel.appendChild(line);
    }

    const followSwayRow = document.createElement('label');
    followSwayRow.className = 'overlay-follow-sway-row';
    const followSway = document.createElement('input');
    followSway.type = 'checkbox';
    followSway.className = 'overlay-follow-sway';
    followSway.checked = item.followSway;
    followSway.addEventListener('change', () =>
      this.setPlacement(item.id, { followSway: followSway.checked })
    );
    const followSwayText = document.createElement('span');
    followSwayText.textContent = '縦の揺れと同期する';
    followSwayRow.append(followSway, followSwayText);
    panel.appendChild(followSwayRow);

    const reset = this.buildButton('overlay-placement-reset', 'リセット', 'リセット', false, () =>
      this.setPlacement(item.id, {
        ...OVERLAY_PLACEMENT_DEFAULT,
        followSway: OVERLAY_FOLLOW_SWAY_DEFAULT,
      })
    );
    reset.removeAttribute('title');
    reset.setAttribute('aria-label', '配置をリセット');
    panel.appendChild(reset);
    return panel;
  }

  private buildButton(
    className: string,
    text: string,
    label: string,
    disabled: boolean,
    onClick: () => void
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = text;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.disabled = disabled;
    button.addEventListener('click', onClick);
    return button;
  }

  private notifyChange(): void {
    this.onChange(this.getValue());
  }

}
