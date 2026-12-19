import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { OverlayPicker, type OverlayPickerValue } from './OverlayPicker.js';
import { DEFAULT_CONFIG, MAX_OVERLAY_ITEMS } from '../shared/constants.js';
import { toFileUrl } from '../shared/pathUtils.js';
import type { OverlayItem } from '../shared/types.js';

function items(n: number): OverlayItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`,
    src: `/path/item${i}.png`,
    enabled: true,
  }));
}

describe('OverlayPicker', () => {
  let onChangeMock: Mock<(value: OverlayPickerValue) => void>;
  let counter: number;

  const create = (opts: Partial<ConstructorParameters<typeof OverlayPicker>[0]> = {}) =>
    new OverlayPicker({
      onChange: onChangeMock,
      createId: () => `new-${counter++}`,
      // ファイル名をそのままパスとして扱う（空文字名は空パス）
      getPathForFile: (file: File) => (file.name ? `/added/${file.name}` : ''),
      ...opts,
    });

  const rows = (p: OverlayPicker) =>
    Array.from(p.getElement().querySelectorAll<HTMLElement>('.overlay-item'));
  const ids = (p: OverlayPicker) => rows(p).map((r) => r.dataset.id);
  const fileInput = (p: OverlayPicker) =>
    p.getElement().querySelector('#overlay-file-input') as HTMLInputElement;
  const toggle = (p: OverlayPicker) =>
    p.getElement().querySelector('#toggle-overlays-enabled') as HTMLInputElement;
  const lastValue = (): OverlayPickerValue =>
    onChangeMock.mock.calls[onChangeMock.mock.calls.length - 1][0];

  function pick(p: OverlayPicker, names: string[]): void {
    const input = fileInput(p);
    const files = names.map((n) => new File(['x'], n, { type: 'image/png' }));
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    // 実ブラウザ同様 value を空にできるようにする
    input.dispatchEvent(new Event('change'));
  }

  beforeEach(() => {
    counter = 0;
    onChangeMock = vi.fn<(value: OverlayPickerValue) => void>();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('初期表示', () => {
    it('行数・順序・ファイル名・サムネイル src が表示されること', () => {
      const p = create({
        initialOverlays: [
          { id: 'a', src: '/Users/x/hat.png', enabled: true },
          { id: 'b', src: 'C:\\Users\\x\\ribbon.png', enabled: false },
        ],
      });
      expect(ids(p)).toEqual(['a', 'b']);
      const names = rows(p).map((r) => r.querySelector('.overlay-name')?.textContent);
      expect(names).toEqual(['hat.png', 'ribbon.png']);
      const thumb = rows(p)[1].querySelector('img.overlay-thumb') as HTMLImageElement;
      expect(thumb.getAttribute('src')).toBe(toFileUrl('C:\\Users\\x\\ribbon.png'));
      const checks = rows(p).map(
        (r) => (r.querySelector('input.overlay-enabled') as HTMLInputElement).checked
      );
      expect(checks).toEqual([true, false]);
    });

    it('見出しと全体トグルが存在し、既定は DEFAULT_CONFIG.overlaysEnabled であること', () => {
      const p = create();
      expect(p.getElement().className).toBe('overlay-picker');
      expect(p.getElement().querySelector('h3.section-title')?.textContent).toBe('装飾アイテム');
      expect(toggle(p).checked).toBe(DEFAULT_CONFIG.overlaysEnabled);
      expect(fileInput(p).multiple).toBe(true);
      expect(rows(p)).toHaveLength(0);
    });

    it('initialEnabled=false が反映され、リストが is-disabled になること', () => {
      const p = create({ initialEnabled: false });
      expect(toggle(p).checked).toBe(false);
      expect(p.getElement().querySelector('.overlay-list')?.classList.contains('is-disabled')).toBe(
        true
      );
    });
  });

  describe('追加', () => {
    it('ファイル選択で末尾に追加され onChange が呼ばれ、input.value が空になること', () => {
      const p = create({ initialOverlays: items(1) });
      pick(p, ['a.png', 'b.png']);
      expect(ids(p)).toEqual(['id-0', 'new-0', 'new-1']);
      expect(onChangeMock).toHaveBeenCalledTimes(1);
      expect(lastValue().overlays.map((o) => o.src)).toEqual([
        '/path/item0.png',
        '/added/a.png',
        '/added/b.png',
      ]);
      expect(lastValue().overlays[1].enabled).toBe(true);
      expect(fileInput(p).value).toBe('');
    });

    it('パスが空のファイルは無視され onChange も呼ばれないこと', () => {
      const p = create();
      pick(p, ['']);
      expect(rows(p)).toHaveLength(0);
      expect(onChangeMock).not.toHaveBeenCalled();
    });

    it('上限を超える複数選択は入る分だけ追加し、残りは追加しなかった旨を表示すること', () => {
      const p = create({ initialOverlays: items(MAX_OVERLAY_ITEMS - 1) });
      pick(p, ['a.png', 'b.png', 'c.png']);
      expect(rows(p)).toHaveLength(MAX_OVERLAY_ITEMS);
      expect(lastValue().overlays).toHaveLength(MAX_OVERLAY_ITEMS);
      expect(fileInput(p).disabled).toBe(true);
      const note = p.getElement().querySelector('.overlay-limit-note') as HTMLElement;
      expect(note.textContent).toContain(`上限（${MAX_OVERLAY_ITEMS} 枚）に達しています`);
      expect(note.textContent).toContain('2 枚');
    });

    it('最初から上限の件数なら file input が disabled で注意書きが出ること', () => {
      const p = create({ initialOverlays: items(MAX_OVERLAY_ITEMS) });
      expect(fileInput(p).disabled).toBe(true);
      expect(p.getElement().querySelector('.overlay-limit-note')?.textContent).toContain('上限');
    });
  });

  describe('削除', () => {
    it('削除すると行が消え onChange が呼ばれ、上限解除で input が再有効化されること', () => {
      const p = create({ initialOverlays: items(MAX_OVERLAY_ITEMS) });
      expect(fileInput(p).disabled).toBe(true);
      (rows(p)[3].querySelector('.overlay-remove') as HTMLButtonElement).click();
      expect(rows(p)).toHaveLength(MAX_OVERLAY_ITEMS - 1);
      expect(ids(p)).not.toContain('id-3');
      expect(lastValue().overlays.map((o) => o.id)).not.toContain('id-3');
      expect(fileInput(p).disabled).toBe(false);
    });
  });

  describe('個別トグル', () => {
    it('個別 ON/OFF が反映され onChange に渡ること', () => {
      const p = create({ initialOverlays: items(2) });
      const cb = rows(p)[1].querySelector('input.overlay-enabled') as HTMLInputElement;
      cb.checked = false;
      cb.dispatchEvent(new Event('change'));
      expect(lastValue().overlays.map((o) => o.enabled)).toEqual([true, false]);
      expect(
        (rows(p)[1].querySelector('input.overlay-enabled') as HTMLInputElement).checked
      ).toBe(false);
    });
  });

  describe('並べ替え', () => {
    it('上へ・下へで順序が入れ替わること', () => {
      const p = create({ initialOverlays: items(3) });
      (rows(p)[1].querySelector('.overlay-move-up') as HTMLButtonElement).click();
      expect(ids(p)).toEqual(['id-1', 'id-0', 'id-2']);
      expect(lastValue().overlays.map((o) => o.id)).toEqual(['id-1', 'id-0', 'id-2']);
      (rows(p)[1].querySelector('.overlay-move-down') as HTMLButtonElement).click();
      expect(ids(p)).toEqual(['id-1', 'id-2', 'id-0']);
    });

    it('先頭行の上へ・末尾行の下へが disabled であること', () => {
      const p = create({ initialOverlays: items(3) });
      const r = rows(p);
      expect((r[0].querySelector('.overlay-move-up') as HTMLButtonElement).disabled).toBe(true);
      expect((r[0].querySelector('.overlay-move-down') as HTMLButtonElement).disabled).toBe(false);
      expect((r[2].querySelector('.overlay-move-down') as HTMLButtonElement).disabled).toBe(true);
      expect((r[2].querySelector('.overlay-move-up') as HTMLButtonElement).disabled).toBe(false);
    });

    it('ボタンはすべて type="button" であること', () => {
      const p = create({ initialOverlays: items(2) });
      const buttons = p.getElement().querySelectorAll('button');
      expect(buttons.length).toBe(6);
      buttons.forEach((b) => expect(b.type).toBe('button'));
    });
  });

  describe('全体トグル', () => {
    it('OFF にしても overlays は残り、onChange で overlaysEnabled=false が渡ること', () => {
      const p = create({ initialOverlays: items(2) });
      toggle(p).checked = false;
      toggle(p).dispatchEvent(new Event('change'));
      expect(lastValue().overlaysEnabled).toBe(false);
      expect(lastValue().overlays).toHaveLength(2);
      expect(rows(p)).toHaveLength(2);
      expect(
        p.getElement().querySelector('.overlay-list')?.classList.contains('is-disabled')
      ).toBe(true);
    });
  });

  describe('setValue / getValue', () => {
    it('setValue は onChange を呼ばず表示を更新すること', () => {
      const p = create();
      p.setValue({ overlays: items(2), overlaysEnabled: false });
      expect(onChangeMock).not.toHaveBeenCalled();
      expect(rows(p)).toHaveLength(2);
      expect(toggle(p).checked).toBe(false);
    });

    it('setValue の一部指定では他方を維持すること', () => {
      const p = create({ initialOverlays: items(2), initialEnabled: false });
      p.setValue({ overlaysEnabled: true });
      expect(rows(p)).toHaveLength(2);
      expect(p.getValue().overlaysEnabled).toBe(true);
    });

    it('getValue は毎回新しい配列・オブジェクトを返し、書き換えても内部に影響しないこと', () => {
      const p = create({ initialOverlays: items(2) });
      const a = p.getValue();
      const b = p.getValue();
      expect(a).not.toBe(b);
      expect(a.overlays).not.toBe(b.overlays);
      a.overlays[0].enabled = false;
      a.overlays.push({ id: 'x', src: '/x.png', enabled: true });
      expect(p.getValue().overlays).toHaveLength(2);
      expect(p.getValue().overlays[0].enabled).toBe(true);
    });

    it('初期値の配列・要素を書き換えないこと', () => {
      const initial = items(2);
      const snapshot = JSON.parse(JSON.stringify(initial));
      const p = create({ initialOverlays: initial });
      (rows(p)[0].querySelector('.overlay-move-down') as HTMLButtonElement).click();
      const cb = rows(p)[0].querySelector('input.overlay-enabled') as HTMLInputElement;
      cb.checked = false;
      cb.dispatchEvent(new Event('change'));
      pick(p, ['a.png']);
      expect(initial).toEqual(snapshot);
    });

    it('DEFAULT_CONFIG.overlays（共有配列）を書き換えないこと', () => {
      const p = create();
      pick(p, ['a.png', 'b.png']);
      expect(DEFAULT_CONFIG.overlays).toEqual([]);
      const q = create();
      expect(rows(q)).toHaveLength(0);
    });
  });

  describe('対応形式', () => {
    it('accept が server の許可拡張子に絞られていること', () => {
      const p = create();
      expect(fileInput(p).accept).toBe('.png,.jpg,.jpeg,.gif,.webp,.svg');
    });

    it('対象外拡張子は追加されず note が出ること', () => {
      const p = create();
      pick(p, ['a.bmp', 'b.avif', 'c.heic', 'd.png']);
      expect(lastValue().overlays.map((o) => o.src)).toEqual(['/added/d.png']);
      const note = p.getElement().querySelector('.overlay-limit-note') as HTMLElement;
      expect(note.textContent).toContain('対応していない形式');
      expect(note.textContent).toContain('3 枚');
    });

    it('対象外のみの場合も追加されず note が出ること', () => {
      const p = create();
      pick(p, ['a.bmp']);
      expect(rows(p)).toHaveLength(0);
      expect(onChangeMock).not.toHaveBeenCalled();
      expect(p.getElement().querySelector('.overlay-limit-note')?.textContent).toContain(
        '対応していない形式'
      );
    });

    it('大文字拡張子は追加されること', () => {
      const p = create();
      pick(p, ['A.PNG', 'B.JpG']);
      expect(rows(p)).toHaveLength(2);
    });
  });

  describe('フォーカス維持', () => {
    const attach = (p: OverlayPicker) => {
      document.body.appendChild(p.getElement());
      return p;
    };
    const btn = (p: OverlayPicker, id: string, cls: string) =>
      p.getElement().querySelector<HTMLElement>(`.overlay-item[data-id="${id}"] .${cls}`)!;

    afterEach(() => {
      document.body.replaceChildren();
    });

    it('下へ移動後、同じ行の下へボタンにフォーカスが戻ること', () => {
      const p = attach(create({ initialOverlays: items(4) }));
      btn(p, 'id-0', 'overlay-move-down').click();
      expect(document.activeElement).toBe(btn(p, 'id-0', 'overlay-move-down'));
    });

    it('端に到達して disabled になったら反対方向のボタンにフォーカスが戻ること', () => {
      const p = attach(create({ initialOverlays: items(3) }));
      btn(p, 'id-1', 'overlay-move-down').click();
      expect(btn(p, 'id-1', 'overlay-move-down')).toHaveProperty('disabled', true);
      expect(document.activeElement).toBe(btn(p, 'id-1', 'overlay-move-up'));
    });

    it('上へ移動後、同じ行の上へボタンにフォーカスが戻ること', () => {
      const p = attach(create({ initialOverlays: items(3) }));
      btn(p, 'id-2', 'overlay-move-up').click();
      expect(document.activeElement).toBe(btn(p, 'id-2', 'overlay-move-up'));
    });

    it('個別トグル後、同じ行のトグルにフォーカスが戻ること', () => {
      const p = attach(create({ initialOverlays: items(2) }));
      const cb = btn(p, 'id-1', 'overlay-enabled') as HTMLInputElement;
      cb.checked = false;
      cb.dispatchEvent(new Event('change'));
      expect(document.activeElement).toBe(btn(p, 'id-1', 'overlay-enabled'));
    });

    it('削除後は次の行（無ければ前の行）の削除ボタンにフォーカスされること', () => {
      const p = attach(create({ initialOverlays: items(3) }));
      btn(p, 'id-1', 'overlay-remove').click();
      expect(document.activeElement).toBe(btn(p, 'id-2', 'overlay-remove'));
      btn(p, 'id-2', 'overlay-remove').click();
      expect(document.activeElement).toBe(btn(p, 'id-0', 'overlay-remove'));
    });

    it('全行を削除したら file input にフォーカスされること', () => {
      const p = attach(create({ initialOverlays: items(1) }));
      btn(p, 'id-0', 'overlay-remove').click();
      expect(document.activeElement).toBe(fileInput(p));
    });
  });
});
