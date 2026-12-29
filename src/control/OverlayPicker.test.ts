import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { OverlayPicker, type OverlayPickerValue } from './OverlayPicker.js';
import { DEFAULT_CONFIG, MAX_OVERLAY_ITEMS, OVERLAY_PLACEMENT_DEFAULT } from '../shared/constants.js';
import { toFileUrl } from '../shared/pathUtils.js';
import type { OverlayItem } from '../shared/types.js';

function items(n: number): OverlayItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`,
    src: `/path/item${i}.png`,
    enabled: true,
    ...OVERLAY_PLACEMENT_DEFAULT,
    followSway: true, behindCharacter: false,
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
          { id: 'a', src: '/Users/x/hat.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
          { id: 'b', src: 'C:\\Users\\x\\ribbon.png', enabled: false, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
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
      expect(onChangeMock).toHaveBeenCalledTimes(1);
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

    it('一覧の端（キャラの行を含む）の上へ・下へが disabled であること', () => {
      const p = create({ initialOverlays: items(3) });
      const r = rows(p);
      // 全アイテムが手前なので一覧の先頭はキャラの行で、先頭アイテムは上へ動ける
      expect((r[0].querySelector('.overlay-move-up') as HTMLButtonElement).disabled).toBe(false);
      expect((r[0].querySelector('.overlay-move-down') as HTMLButtonElement).disabled).toBe(false);
      expect((r[2].querySelector('.overlay-move-down') as HTMLButtonElement).disabled).toBe(true);
      expect((r[2].querySelector('.overlay-move-up') as HTMLButtonElement).disabled).toBe(false);
    });

    it('ボタンはすべて type="button" であること', () => {
      const p = create({ initialOverlays: items(2) });
      const buttons = p.getElement().querySelectorAll('button');
      expect(buttons.length).toBe(10); // 各行: 配置・上へ・下へ・削除、キャラの行: 上へ・下へ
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
      expect(onChangeMock).toHaveBeenCalledTimes(1);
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
      a.overlays.push({ id: 'x', src: '/x.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false });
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

  describe('配置の調整 UI', () => {
    const attach = (p: OverlayPicker) => {
      document.body.appendChild(p.getElement());
      return p;
    };
    afterEach(() => {
      document.body.replaceChildren();
    });
    const ptoggle = (p: OverlayPicker, id: string) =>
      p.getElement().querySelector<HTMLButtonElement>(
        `.overlay-item[data-id="${id}"] .overlay-placement-toggle`
      )!;
    const range = (p: OverlayPicker, id: string, field: string) =>
      p.getElement().querySelector<HTMLInputElement>(
        `.overlay-item[data-id="${id}"] .overlay-range[data-field="${field}"]`
      )!;
    const num = (p: OverlayPicker, id: string, field: string) =>
      p.getElement().querySelector<HTMLInputElement>(
        `.overlay-item[data-id="${id}"] .overlay-number[data-field="${field}"]`
      )!;
    const panels = (p: OverlayPicker) => p.getElement().querySelectorAll('.overlay-placement');
    const slide = (el: HTMLInputElement, v: number) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input'));
    };
    const commit = (el: HTMLInputElement, v: string) => {
      el.value = v;
      el.dispatchEvent(new Event('change'));
    };

    it('初期は閉じており、開くと 3 項目のスライダーと数値欄が範囲・値つきで出ること', () => {
      const p = create({
        initialOverlays: [{ id: 'a', src: '/a.png', enabled: true, x: 20, y: 30, scale: 150, rotation: 0, followSway: true, behindCharacter: false }],
      });
      expect(panels(p)).toHaveLength(0);
      expect(ptoggle(p, 'a').getAttribute('aria-expanded')).toBe('false');
      ptoggle(p, 'a').click();
      expect(panels(p)).toHaveLength(1);
      expect(ptoggle(p, 'a').getAttribute('aria-expanded')).toBe('true');
      expect(range(p, 'a', 'x').value).toBe('20');
      expect(num(p, 'a', 'y').value).toBe('30');
      expect(range(p, 'a', 'scale').value).toBe('150');
      expect(range(p, 'a', 'scale').min).toBe('10');
      expect(range(p, 'a', 'scale').max).toBe('300');
      expect(range(p, 'a', 'x').min).toBe('-50');
      expect(num(p, 'a', 'x').max).toBe('150');
    });

    it('開閉しても onChange は呼ばれないこと', () => {
      const p = create({ initialOverlays: items(1) });
      ptoggle(p, 'id-0').click();
      ptoggle(p, 'id-0').click();
      expect(panels(p)).toHaveLength(0);
      expect(onChangeMock).not.toHaveBeenCalled();
    });

    it('同時に開ける行は 1 つで、別の行を開くと前の行は閉じること', () => {
      const p = create({ initialOverlays: items(2) });
      ptoggle(p, 'id-0').click();
      ptoggle(p, 'id-1').click();
      expect(panels(p)).toHaveLength(1);
      expect(ptoggle(p, 'id-0').getAttribute('aria-expanded')).toBe('false');
      expect(ptoggle(p, 'id-1').getAttribute('aria-expanded')).toBe('true');
      expect(range(p, 'id-1', 'x')).not.toBeNull();
    });

    it('スライダー操作で数値欄が同期し onChange に新しい値が渡ること', () => {
      const p = create({ initialOverlays: items(2) });
      ptoggle(p, 'id-1').click();
      slide(range(p, 'id-1', 'x'), 75);
      expect(num(p, 'id-1', 'x').value).toBe('75');
      expect(lastValue().overlays[1].x).toBe(75);
      expect(lastValue().overlays[0].x).toBe(50);
      expect(onChangeMock).toHaveBeenCalledTimes(1);
    });

    it('スライダー操作でリスト・行・スライダーの DOM が作り直されないこと', () => {
      const p = create({ initialOverlays: items(2) });
      ptoggle(p, 'id-0').click();
      const row = rows(p)[0];
      const slider = range(p, 'id-0', 'scale');
      const panel = panels(p)[0];
      slide(slider, 120);
      slide(slider, 130);
      expect(rows(p)[0]).toBe(row);
      expect(range(p, 'id-0', 'scale')).toBe(slider);
      expect(panels(p)[0]).toBe(panel);
      expect(onChangeMock).toHaveBeenCalledTimes(2);
    });

    it('数値欄の確定で範囲内に丸められ、スライダーも同期すること', () => {
      const p = create({ initialOverlays: items(1) });
      ptoggle(p, 'id-0').click();
      commit(num(p, 'id-0', 'scale'), '999');
      expect(num(p, 'id-0', 'scale').value).toBe('300');
      expect(range(p, 'id-0', 'scale').value).toBe('300');
      expect(lastValue().overlays[0].scale).toBe(300);
      commit(num(p, 'id-0', 'x'), '-999');
      expect(num(p, 'id-0', 'x').value).toBe('-50');
      expect(lastValue().overlays[0].x).toBe(-50);
      commit(num(p, 'id-0', 'y'), '33.4');
      expect(num(p, 'id-0', 'y').value).toBe('33');
      expect(lastValue().overlays[0].y).toBe(33);
    });

    it('数値欄が空・非数のときは現在値に戻り、通知されないこと', () => {
      const p = create({ initialOverlays: items(1) });
      ptoggle(p, 'id-0').click();
      commit(num(p, 'id-0', 'x'), '');
      expect(num(p, 'id-0', 'x').value).toBe('50');
      commit(num(p, 'id-0', 'x'), 'abc');
      expect(num(p, 'id-0', 'x').value).toBe('50');
      expect(onChangeMock).not.toHaveBeenCalled();
    });

    it('リセットで 3 項目が既定値に戻り、onChange に渡ること', () => {
      const p = create({
        initialOverlays: [{ id: 'a', src: '/a.png', enabled: true, x: 10, y: 20, scale: 30, rotation: 0, followSway: true, behindCharacter: false }],
      });
      ptoggle(p, 'a').click();
      (p.getElement().querySelector('.overlay-placement-reset') as HTMLButtonElement).click();
      expect(range(p, 'a', 'x').value).toBe(String(OVERLAY_PLACEMENT_DEFAULT.x));
      expect(num(p, 'a', 'y').value).toBe(String(OVERLAY_PLACEMENT_DEFAULT.y));
      expect(num(p, 'a', 'scale').value).toBe(String(OVERLAY_PLACEMENT_DEFAULT.scale));
      expect(lastValue().overlays[0]).toMatchObject(OVERLAY_PLACEMENT_DEFAULT);
      expect(onChangeMock).toHaveBeenCalledTimes(1);
    });

    it('回転は -180〜180 / °単位のスライダーと数値欄があり、操作で値が変わり onChange が呼ばれること', () => {
      const p = create({ initialOverlays: items(1) });
      ptoggle(p, 'id-0').click();
      expect(range(p, 'id-0', 'rotation').min).toBe('-180');
      expect(range(p, 'id-0', 'rotation').max).toBe('180');
      expect(range(p, 'id-0', 'rotation').value).toBe('0');
      expect(p.getElement().querySelector('.overlay-placement')!.textContent).toContain('°');
      slide(range(p, 'id-0', 'rotation'), 45);
      expect(num(p, 'id-0', 'rotation').value).toBe('45');
      expect(lastValue().overlays[0].rotation).toBe(45);
      commit(num(p, 'id-0', 'rotation'), '-90');
      expect(range(p, 'id-0', 'rotation').value).toBe('-90');
      expect(lastValue().overlays[0].rotation).toBe(-90);
      expect(onChangeMock).toHaveBeenCalledTimes(2);
    });

    it('回転の範囲外は丸められ、スライダー操作中に行の DOM を作り直さないこと', () => {
      const p = create({ initialOverlays: items(1) });
      ptoggle(p, 'id-0').click();
      commit(num(p, 'id-0', 'rotation'), '999');
      expect(num(p, 'id-0', 'rotation').value).toBe('180');
      expect(lastValue().overlays[0].rotation).toBe(180);
      commit(num(p, 'id-0', 'rotation'), '-999');
      expect(lastValue().overlays[0].rotation).toBe(-180);
      commit(num(p, 'id-0', 'rotation'), '10.4');
      expect(lastValue().overlays[0].rotation).toBe(10);
      const slider = range(p, 'id-0', 'rotation');
      const row = rows(p)[0];
      slide(slider, 20);
      slide(slider, 30);
      expect(range(p, 'id-0', 'rotation')).toBe(slider);
      expect(rows(p)[0]).toBe(row);
    });

    it('リセットで回転も 0 に戻ること。新規アイテムの回転は 0', () => {
      const p = create({
        initialOverlays: [{ id: 'a', src: '/a.png', enabled: true, x: 10, y: 20, scale: 30, rotation: 77, followSway: true, behindCharacter: false }],
      });
      ptoggle(p, 'a').click();
      expect(num(p, 'a', 'rotation').value).toBe('77');
      (p.getElement().querySelector('.overlay-placement-reset') as HTMLButtonElement).click();
      expect(num(p, 'a', 'rotation').value).toBe('0');
      expect(lastValue().overlays[0].rotation).toBe(0);
    });

    const followSway = (p: OverlayPicker) =>
      p.getElement().querySelector('input.overlay-follow-sway') as HTMLInputElement;
    const check = (el: HTMLInputElement, checked: boolean) => {
      el.checked = checked;
      el.dispatchEvent(new Event('change'));
    };

    it('「縦の揺れと同期する」の切り替えで値が変わり onChange が呼ばれ、DOM は作り直されないこと', () => {
      const p = create({ initialOverlays: items(2) });
      ptoggle(p, 'id-0').click();
      const row = rows(p)[0];
      const panel = panels(p)[0];
      const box = followSway(p);
      expect(box.checked).toBe(true);
      expect(panel.textContent).toContain('縦の揺れと同期する');
      check(box, false);
      expect(lastValue().overlays.map((o) => o.followSway)).toEqual([false, true]);
      check(box, true);
      expect(lastValue().overlays[0].followSway).toBe(true);
      expect(onChangeMock).toHaveBeenCalledTimes(2);
      expect(rows(p)[0]).toBe(row);
      expect(panels(p)[0]).toBe(panel);
      expect(followSway(p)).toBe(box);
    });

    it('リセットで followSway が true に戻り、表示も更新されること', () => {
      const p = create({ initialOverlays: items(1).map((o) => ({ ...o, followSway: false })) });
      ptoggle(p, 'id-0').click();
      expect(followSway(p).checked).toBe(false);
      (p.getElement().querySelector('.overlay-placement-reset') as HTMLButtonElement).click();
      expect(followSway(p).checked).toBe(true);
      expect(lastValue().overlays[0].followSway).toBe(true);
      expect(onChangeMock).toHaveBeenCalledTimes(1);
    });

    it('setValue で followSway の表示が反映されること（onChange は呼ばない）', () => {
      const p = create({ initialOverlays: items(1) });
      ptoggle(p, 'id-0').click();
      p.setValue({ overlays: items(1).map((o) => ({ ...o, followSway: false })) });
      expect(followSway(p).checked).toBe(false);
      expect(p.getValue().overlays[0].followSway).toBe(false);
      expect(onChangeMock).not.toHaveBeenCalled();
    });

    it('新規アイテムの followSway は true であること', () => {
      const p = create();
      pick(p, ['new.png']);
      expect(lastValue().overlays[0].followSway).toBe(true);
    });

    it('開いている行は並べ替え・個別トグルで作り直しても開いたままであること', () => {
      const p = attach(create({ initialOverlays: items(3) }));
      ptoggle(p, 'id-1').click();
      (rows(p)[1].querySelector('.overlay-move-down') as HTMLButtonElement).click();
      expect(ids(p)).toEqual(['id-0', 'id-2', 'id-1']);
      expect(panels(p)).toHaveLength(1);
      expect(rows(p)[2].querySelector('.overlay-placement')).not.toBeNull();
      const cb = rows(p)[2].querySelector('input.overlay-enabled') as HTMLInputElement;
      cb.checked = false;
      cb.dispatchEvent(new Event('change'));
      expect(panels(p)).toHaveLength(1);
    });

    it('開閉後に配置ボタンにフォーカスが戻ること', () => {
      const p = attach(create({ initialOverlays: items(2) }));
      ptoggle(p, 'id-0').click();
      expect(document.activeElement).toBe(ptoggle(p, 'id-0'));
    });

    it('開いている行を削除するとパネルが消え、別の行は閉じたままであること', () => {
      const p = create({ initialOverlays: items(2) });
      ptoggle(p, 'id-0').click();
      (rows(p)[0].querySelector('.overlay-remove') as HTMLButtonElement).click();
      expect(panels(p)).toHaveLength(0);
    });

    it('setValue で配置値の表示が更新され、開いた行が消えたら閉じること', () => {
      const p = create({ initialOverlays: items(2) });
      ptoggle(p, 'id-0').click();
      p.setValue({
        overlays: [{ id: 'id-0', src: '/path/item0.png', enabled: true, x: 11, y: 22, scale: 33, rotation: 0, followSway: true, behindCharacter: false }],
      });
      expect(range(p, 'id-0', 'x').value).toBe('11');
      expect(num(p, 'id-0', 'scale').value).toBe('33');
      p.setValue({ overlays: items(1).map((o) => ({ ...o, id: 'zzz' })) });
      expect(panels(p)).toHaveLength(0);
    });

    it('配置の変更は初期値の配列・要素を書き換えないこと', () => {
      const initial = items(1);
      const snapshot = JSON.parse(JSON.stringify(initial));
      const p = create({ initialOverlays: initial });
      ptoggle(p, 'id-0').click();
      slide(range(p, 'id-0', 'x'), 10);
      expect(initial).toEqual(snapshot);
      const v = p.getValue();
      v.overlays[0].x = 99;
      expect(p.getValue().overlays[0].x).toBe(10);
    });

    it('追加・削除・並べ替えで onChange が呼ばれること', () => {
      const p = create({ initialOverlays: items(2) });
      pick(p, ['a.png']);
      (rows(p)[0].querySelector('.overlay-move-down') as HTMLButtonElement).click();
      (rows(p)[0].querySelector('.overlay-remove') as HTMLButtonElement).click();
      expect(onChangeMock).toHaveBeenCalledTimes(3);
    });
  });

  describe('キャラクター本体の行', () => {
    afterEach(() => {
      document.body.replaceChildren();
    });
    /** 一覧の表示順（キャラの行は 'C'） */
    const order = (p: OverlayPicker) =>
      Array.from(p.getElement().querySelector('.overlay-list')!.children).map((el) =>
        el.classList.contains('overlay-character-row') ? 'C' : (el as HTMLElement).dataset.id
      );
    const layered = (behind: number, n: number) =>
      items(n).map((o, i) => ({ ...o, behindCharacter: i < behind }));
    const charBtn = (p: OverlayPicker, dir: 'up' | 'down') =>
      p.getElement().querySelector<HTMLButtonElement>(`.overlay-character-row .overlay-move-${dir}`)!;
    const itemBtn = (p: OverlayPicker, id: string, cls: string) =>
      p.getElement().querySelector<HTMLButtonElement>(`.overlay-item[data-id="${id}"] .${cls}`)!;
    const flags = () => lastValue().overlays.map((o) => o.behindCharacter);
    const orderOfValue = () => lastValue().overlays.map((o) => o.id);

    it('アイテム 0 個でも 1 行だけ表示され、↑↓ は disabled で他の操作は持たないこと', () => {
      const p = create();
      expect(order(p)).toEqual(['C']);
      const row = p.getElement().querySelector('.overlay-character-row')!;
      expect(row.textContent).toContain('キャラクター本体');
      expect(row.classList.contains('overlay-item')).toBe(false);
      expect(row.querySelectorAll('button')).toHaveLength(2);
      expect(row.querySelectorAll('input')).toHaveLength(0);
      expect(charBtn(p, 'up').disabled).toBe(true);
      expect(charBtn(p, 'down').disabled).toBe(true);
    });

    it('behind のアイテム数の位置に表示されること', () => {
      expect(order(create({ initialOverlays: items(2) }))).toEqual(['C', 'id-0', 'id-1']);
      expect(order(create({ initialOverlays: layered(1, 2) }))).toEqual(['id-0', 'C', 'id-1']);
      expect(order(create({ initialOverlays: layered(2, 2) }))).toEqual(['id-0', 'id-1', 'C']);
    });

    it('アイテムがキャラの行を ↑ / ↓ で越えると behindCharacter が切り替わり、配列順は不変であること', () => {
      const p = create({ initialOverlays: items(2) });
      itemBtn(p, 'id-0', 'overlay-move-up').click();
      expect(order(p)).toEqual(['id-0', 'C', 'id-1']);
      expect(flags()).toEqual([true, false]);
      expect(orderOfValue()).toEqual(['id-0', 'id-1']);
      itemBtn(p, 'id-0', 'overlay-move-down').click();
      expect(order(p)).toEqual(['C', 'id-0', 'id-1']);
      expect(flags()).toEqual([false, false]);
      expect(onChangeMock).toHaveBeenCalledTimes(2);
    });

    it('同じグループ内の ↑↓ は配列内で入れ替わり、behindCharacter は変わらないこと', () => {
      const p = create({ initialOverlays: layered(2, 4) });
      itemBtn(p, 'id-1', 'overlay-move-up').click();
      itemBtn(p, 'id-2', 'overlay-move-down').click();
      expect(order(p)).toEqual(['id-1', 'id-0', 'C', 'id-3', 'id-2']);
      expect(flags()).toEqual([true, true, false, false]);
    });

    it('キャラの行の ↑ は直上のアイテムを手前にし、↓ は直下のアイテムを後ろにすること', () => {
      const p = create({ initialOverlays: layered(2, 3) });
      charBtn(p, 'up').click();
      expect(order(p)).toEqual(['id-0', 'C', 'id-1', 'id-2']);
      expect(flags()).toEqual([true, false, false]);
      charBtn(p, 'down').click();
      charBtn(p, 'down').click();
      expect(order(p)).toEqual(['id-0', 'id-1', 'id-2', 'C']);
      expect(flags()).toEqual([true, true, true]);
      expect(orderOfValue()).toEqual(['id-0', 'id-1', 'id-2']);
      expect(onChangeMock).toHaveBeenCalledTimes(3);
    });

    it('一覧の端でキャラの行とアイテムの ↑↓ が disabled になること', () => {
      const front = create({ initialOverlays: items(2) });
      expect(charBtn(front, 'up').disabled).toBe(true);
      expect(charBtn(front, 'down').disabled).toBe(false);
      expect(itemBtn(front, 'id-1', 'overlay-move-down').disabled).toBe(true);
      const back = create({ initialOverlays: layered(2, 2) });
      expect(charBtn(back, 'up').disabled).toBe(false);
      expect(charBtn(back, 'down').disabled).toBe(true);
      expect(itemBtn(back, 'id-0', 'overlay-move-up').disabled).toBe(true);
      expect(itemBtn(back, 'id-1', 'overlay-move-down').disabled).toBe(false);
    });

    it('移動後は同じボタンに、端で disabled なら反対方向にフォーカスが戻ること', () => {
      const p = create({ initialOverlays: items(2) });
      document.body.appendChild(p.getElement());
      charBtn(p, 'down').click();
      expect(document.activeElement).toBe(charBtn(p, 'down'));
      charBtn(p, 'down').click();
      expect(document.activeElement).toBe(charBtn(p, 'up'));
      itemBtn(p, 'id-1', 'overlay-move-down').click();
      expect(document.activeElement).toBe(itemBtn(p, 'id-1', 'overlay-move-up'));
    });

    it('キャラの行を越えても開いている配置パネルは開いたままであること', () => {
      const p = create({ initialOverlays: items(2) });
      itemBtn(p, 'id-0', 'overlay-placement-toggle').click();
      itemBtn(p, 'id-0', 'overlay-move-up').click();
      charBtn(p, 'up').click();
      expect(p.getElement().querySelector('.overlay-item[data-id="id-0"] .overlay-placement')).not.toBeNull();
    });

    it('setValue で位置が反映され、順序が混在していても behind が先になること', () => {
      const p = create({ initialOverlays: items(2) });
      p.setValue({ overlays: items(2).map((o, i) => ({ ...o, behindCharacter: i === 1 })) });
      expect(order(p)).toEqual(['id-1', 'C', 'id-0']);
      expect(p.getValue().overlays.map((o) => o.id)).toEqual(['id-1', 'id-0']);
      expect(onChangeMock).not.toHaveBeenCalled();
    });

    it('新規追加は末尾（最前面）で behindCharacter は false であること', () => {
      const p = create({ initialOverlays: layered(1, 1) });
      pick(p, ['a.png']);
      expect(order(p)).toEqual(['id-0', 'C', 'new-0']);
      expect(flags()).toEqual([true, false]);
    });

    it('配置のリセットでは behindCharacter が変わらないこと', () => {
      const p = create({ initialOverlays: layered(1, 1) });
      itemBtn(p, 'id-0', 'overlay-placement-toggle').click();
      (p.getElement().querySelector('.overlay-placement-reset') as HTMLButtonElement).click();
      expect(flags()).toEqual([true]);
      expect(order(p)).toEqual(['id-0', 'C']);
    });

    it('削除するとキャラの行の位置が追従すること', () => {
      const p = create({ initialOverlays: layered(1, 2) });
      itemBtn(p, 'id-0', 'overlay-remove').click();
      expect(order(p)).toEqual(['C', 'id-1']);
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
