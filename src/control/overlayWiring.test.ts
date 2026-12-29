import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEFAULT_CONFIG } from '../shared/constants.js';
import type { AppConfig } from '../shared/types.js';

// control/index.ts の AUTO_SAVE_RETRY_INTERVAL_MS / AUTO_SAVE_MAX_RETRIES と同じ値
const AUTO_SAVE_RETRY_INTERVAL_MS = 1000;
const AUTO_SAVE_MAX_RETRIES = 5;

const mocks = vi.hoisted(() => ({
  getConfig: vi.fn(),
  setConfig: vi.fn(),
  onConfigUpdated: vi.fn(),
  togglePreview: vi.fn(),
}));

vi.mock('../renderer/ipcClient', () => ({
  ipcClient: {
    getConfig: () => mocks.getConfig(),
    setConfig: (c: unknown) => mocks.setConfig(c),
    onConfigUpdated: (cb: unknown) => mocks.onConfigUpdated(cb),
    togglePreview: () => mocks.togglePreview(),
  },
  isElectronContext: () => false,
}));

const BASE_HTML = `
  <nav>
    <button class="tab-button active" data-tab="images">画像</button>
    <button class="tab-button" data-tab="items">アイテム</button>
    <button class="tab-button" data-tab="params">パラメーター</button>
  </nav>
  <section id="tab-images"></section>
  <section id="tab-items" hidden></section>
  <section id="tab-params" hidden></section>
  <footer>
    <button id="preview-toggle-button" type="button">隠す</button>
    <button id="save-button" type="button">保存</button>
    <span id="status-message"></span>
  </footer>
`;

function makeConfig(): AppConfig {
  return {
    ...DEFAULT_CONFIG,
    images: { closed_open: '/a.png', open_open: '/b.png' },
    overlays: [
      { id: 'o1', src: '/items/hat.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
      { id: 'o2', src: '/items/ribbon.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
    ],
    overlaysEnabled: true,
  };
}

async function boot(config: AppConfig): Promise<void> {
  vi.resetModules();
  document.body.innerHTML = BASE_HTML;
  mocks.getConfig.mockResolvedValue(config);
  // 過去の boot で document に残った DOMContentLoaded リスナーを再発火させないよう、
  // この回のモジュールが登録したハンドラだけを直接呼ぶ
  const spy = vi.spyOn(document, 'addEventListener');
  await import('./index');
  const entry = spy.mock.calls.find(([type]) => type === 'DOMContentLoaded');
  spy.mockRestore();
  (entry?.[1] as () => void)();
  await vi.waitFor(() => {
    expect(document.querySelector('.overlay-picker')).not.toBeNull();
  });
}

async function save(): Promise<void> {
  (document.getElementById('save-button') as HTMLButtonElement).click();
  await vi.waitFor(() => expect(mocks.setConfig).toHaveBeenCalled());
}

// ---------- main の挙動を模したサーバー ----------
// main は書き込みを到着順に処理し、「設定を反映 → 応答」の順で返す。
// CONFIG_UPDATED は書き込みの送信元（設定画面）には送られない（外部更新のテストは externalUpdate() で送る）。
// hold = true の間は処理（反映・通知・応答）を release() まで遅らせる。
interface QueuedWrite {
  config: Partial<AppConfig>;
  resolve: (v: { success: boolean }) => void;
  reject: (e: unknown) => void;
}

const server = {
  store: undefined as unknown as AppConfig,
  hold: false,
  queue: [] as QueuedWrite[],
  /** 残りの失敗させる回数。'false' は success: false、'throw' は例外。失敗した書き込みは反映も通知もされない */
  failures: 0,
  failMode: 'false' as 'false' | 'throw',
  listener: undefined as ((c: AppConfig) => void) | undefined,
  /** 設定の反映後に store を加工する（main 側での別の変更を模す） */
  afterMerge: undefined as ((store: AppConfig) => void) | undefined,
};

function processWrite(w: QueuedWrite): void {
  if (server.failures > 0) {
    server.failures--;
    if (server.failMode === 'throw') w.reject(new Error('boom'));
    else w.resolve({ success: false });
    return;
  }
  server.store = { ...server.store, ...structuredClone(w.config) } as AppConfig;
  server.afterMerge?.(server.store);
  w.resolve({ success: true });
}

/** 設定画面以外（プレビューなど）による更新の通知を、設定画面へ 1 回送る */
function externalUpdate(config: AppConfig): void {
  server.store = structuredClone(config);
  server.listener?.(structuredClone(config));
}

/** 保留中の書き込みを到着順にすべて処理し、応答まで進める */
async function release(): Promise<void> {
  while (server.queue.length > 0) processWrite(server.queue.shift()!);
  await vi.advanceTimersByTimeAsync(0);
}

function installServer(config: AppConfig): void {
  server.store = structuredClone(config);
  server.hold = false;
  server.queue = [];
  server.failures = 0;
  server.failMode = 'false';
  server.listener = undefined;
  server.afterMerge = undefined;
  mocks.onConfigUpdated.mockImplementation((cb: (c: AppConfig) => void) => {
    server.listener = cb;
  });
  mocks.setConfig.mockImplementation(
    (config: Partial<AppConfig>) =>
      new Promise((resolve, reject) => {
        const w: QueuedWrite = { config: structuredClone(config), resolve, reject };
        if (server.hold) server.queue.push(w);
        else processWrite(w);
      })
  );
}

const openRow = (id: string) =>
  (document.querySelector(`.overlay-item[data-id="${id}"] .overlay-placement-toggle`) as HTMLButtonElement).click();
const sliderOf = (id: string, field: string) =>
  document.querySelector(`.overlay-item[data-id="${id}"] .overlay-range[data-field="${field}"]`) as HTMLInputElement;
const slideTo = (id: string, field: string, v: number) => {
  const el = sliderOf(id, field);
  el.value = String(v);
  el.dispatchEvent(new Event('input'));
};
const rowIds = () => Array.from(document.querySelectorAll<HTMLElement>('.overlay-item')).map((r) => r.dataset.id);
const thresholdSlider = () => document.querySelector('#tab-params input[type="range"]') as HTMLInputElement;
const editThreshold = (v: string) => {
  const th = thresholdSlider();
  th.value = v;
  th.dispatchEvent(new Event('input'));
};
const statusEl = () => document.getElementById('status-message') as HTMLElement;
const sent = (call: number) => mocks.setConfig.mock.calls[call][0] as Partial<AppConfig>;
const addFile = (path: string) => {
  const input = document.getElementById('overlay-file-input') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'new.png')], configurable: true });
  (window as unknown as { electronAPI: unknown }).electronAPI = { getPathForFile: () => path };
  input.dispatchEvent(new Event('change'));
};

describe('control/index.ts と OverlayPicker の配線', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installServer(makeConfig());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    // 過去の boot が登録した beforeunload リスナーの後始末（保留中の送信を流してタイマーを止める）
    window.dispatchEvent(new Event('beforeunload'));
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    document.body.innerHTML = '';
  });

  it('アイテムタブに OverlayPicker が配置されること', async () => {
    await boot(makeConfig());
    expect(document.querySelectorAll('#tab-items .overlay-item')).toHaveLength(2);
  });

  it('削除は即時に自動保存され、その後の保存ボタンでも 1 件のままであること', async () => {
    await boot(makeConfig());
    (document.querySelector('.overlay-item .overlay-remove') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.store.overlays.map((o) => o.id)).toEqual(['o2']);
    mocks.setConfig.mockClear();
    await save();
    expect(sent(0).overlays!.map((o) => o.id)).toEqual(['o2']);
  });

  it('並べ替えが自動保存され、画面と一致すること', async () => {
    await boot(makeConfig());
    (document.querySelector('.overlay-item[data-id="o1"] .overlay-move-down') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.store.overlays.map((o) => o.id)).toEqual(['o2', 'o1']);
    expect(rowIds()).toEqual(['o2', 'o1']);
  });

  it('全体 OFF は即時に自動保存され、overlaysEnabled と overlays だけが渡ること', async () => {
    await boot(makeConfig());
    const toggle = document.getElementById('toggle-overlays-enabled') as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(mocks.setConfig).toHaveBeenCalledTimes(1);
    expect(Object.keys(sent(0)).sort()).toEqual(['overlays', 'overlaysEnabled']);
    expect(sent(0).overlaysEnabled).toBe(false);
    expect(sent(0).overlays).toHaveLength(2);
  });

  it('保存ボタンは currentConfig 全体（images 含む）を送り、アイテムタブの値が巻き戻らないこと', async () => {
    await boot(makeConfig());
    const toggle = document.getElementById('toggle-overlays-enabled') as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    mocks.setConfig.mockClear();
    await save();
    expect(sent(0).overlaysEnabled).toBe(false);
    expect(sent(0).images).toBeDefined();
  });

  describe('自動保存', () => {
    it('追加 → 配置を動かすと、保存ボタンなしで新規アイテムと配置が保存されること', async () => {
      await boot(makeConfig());
      addFile('/items/new.png');
      const newId = rowIds()[2]!;
      expect(newId).toBeTruthy();
      openRow(newId);
      slideTo(newId, 'x', 10);
      await vi.advanceTimersByTimeAsync(100);
      const saved = server.store.overlays;
      expect(saved.map((o) => o.id)).toEqual(['o1', 'o2', newId]);
      expect(saved[2]).toMatchObject({ src: '/items/new.png', x: 10 });
      // 画面も保たれている
      expect(rowIds()).toEqual(['o1', 'o2', newId]);
      expect(sliderOf(newId, 'x').value).toBe('10');
    });

    it('overlays / overlaysEnabled 以外は送らず、他タブの未保存の編集がアイテム操作後も残り、保存ボタンで初めて保存されること', async () => {
      await boot(makeConfig());
      editThreshold('0.3');
      openRow('o1');
      slideTo('o1', 'x', 80);
      (document.querySelector('.overlay-item[data-id="o2"] .overlay-remove') as HTMLButtonElement).click();
      await vi.advanceTimersByTimeAsync(200);
      for (const [c] of mocks.setConfig.mock.calls) {
        expect(Object.keys(c as object).sort()).toEqual(['overlays', 'overlaysEnabled']);
      }
      // 画面にも currentConfig（保存ボタンで送る内容）にも残る
      expect(thresholdSlider().value).toBe('0.3');
      expect(server.store.threshold).toBe(DEFAULT_CONFIG.threshold);
      mocks.setConfig.mockClear();
      await save();
      expect(sent(0).threshold).toBe(0.3);
      expect(server.store.threshold).toBe(0.3);
    });

    it('スロットルで先頭は即送信、連続操作の末尾の値が必ず送られること', async () => {
      server.hold = true;
      await boot(makeConfig());
      openRow('o1');
      slideTo('o1', 'x', 60);
      slideTo('o1', 'x', 70);
      slideTo('o1', 'x', 80);
      expect(mocks.setConfig).toHaveBeenCalledTimes(1);
      expect(sent(0).overlays![0].x).toBe(60);
      vi.advanceTimersByTime(50);
      expect(mocks.setConfig).toHaveBeenCalledTimes(2);
      expect(sent(1).overlays![0].x).toBe(80);
      vi.advanceTimersByTime(200);
      expect(mocks.setConfig).toHaveBeenCalledTimes(2);
      await release();
      expect(server.store.overlays[0].x).toBe(80);
    });

    it('保存ボタンの処理中（応答保留）にアイテムを操作しても失われず、最終値が画面と一致すること', async () => {
      server.hold = true;
      await boot(makeConfig());
      editThreshold('0.3');
      (document.getElementById('save-button') as HTMLButtonElement).click();
      // 保存の処理中にアイテムを削除・配置変更
      (document.querySelector('.overlay-item[data-id="o2"] .overlay-remove') as HTMLButtonElement).click();
      openRow('o1');
      slideTo('o1', 'x', 77);
      await release();
      await vi.advanceTimersByTimeAsync(200);
      await release();
      expect(server.store.overlays.map((o) => ({ id: o.id, x: o.x }))).toEqual([{ id: 'o1', x: 77 }]);
      expect(rowIds()).toEqual(['o1']);
      expect(sliderOf('o1', 'x').value).toBe('77');
      expect(server.store.threshold).toBe(0.3);
    });

    it('自動保存の送信中（応答保留）に保存ボタンを押しても、他タブの未保存の編集が消えず保存されること', async () => {
      server.hold = true;
      await boot(makeConfig());
      editThreshold('0.3');
      openRow('o1');
      slideTo('o1', 'x', 80); // 自動保存を送信（保留）
      (document.getElementById('save-button') as HTMLButtonElement).click();
      // 保留中でも画面から消えない
      expect(thresholdSlider().value).toBe('0.3');
      await release();
      expect(thresholdSlider().value).toBe('0.3');
      expect(server.store.threshold).toBe(0.3);
      expect(server.store.overlays[0].x).toBe(80);
    });

    it('同じ値に戻す操作を挟んだ連続操作でも、最終的に保存値と画面が一致すること', async () => {
      server.hold = true;
      await boot(makeConfig());
      openRow('o1');
      slideTo('o1', 'x', 60);
      slideTo('o1', 'x', 50); // 元の値に戻す
      vi.advanceTimersByTime(50);
      slideTo('o1', 'x', 60);
      slideTo('o1', 'x', 50);
      vi.advanceTimersByTime(50);
      await release();
      await vi.advanceTimersByTimeAsync(200);
      await release();
      expect(server.store.overlays[0].x).toBe(50);
      expect(sliderOf('o1', 'x').value).toBe('50');
    });

    it('スライダーの連続 input の間にどの通知が届いても、行とスライダーの DOM ノードが作り直されないこと', async () => {
      server.hold = true;
      await boot(makeConfig());
      openRow('o1');
      const row = document.querySelector('.overlay-item[data-id="o1"]');
      const slider = sliderOf('o1', 'x');
      slideTo('o1', 'x', 60); // 自動保存を送信（保留）
      // 外部更新（控えが空ではない状況でも）が届く
      externalUpdate({ ...makeConfig(), overlays: [{ ...makeConfig().overlays[0], x: 5 }] });
      expect(sliderOf('o1', 'x')).toBe(slider);
      slideTo('o1', 'x', 70);
      await release();
      expect(document.querySelector('.overlay-item[data-id="o1"]')).toBe(row);
      expect(sliderOf('o1', 'x')).toBe(slider);
      slideTo('o1', 'x', 75);
      vi.advanceTimersByTime(50);
      await release();
      expect(sliderOf('o1', 'x')).toBe(slider);
      expect(slider.value).toBe('75');
      expect(server.store.overlays[0].x).toBe(75);
    });

    it('自動保存の通知では内容が同じなら DOM を作り直さないこと（外部更新でも同一内容なら据え置き）', async () => {
      await boot(makeConfig());
      openRow('o1');
      const row = document.querySelector('.overlay-item[data-id="o1"]');
      server.listener!(structuredClone(server.store));
      expect(document.querySelector('.overlay-item[data-id="o1"]')).toBe(row);
    });

    it('失敗すると表示され、一定間隔で再送されて最終的に保存されること', async () => {
      await boot(makeConfig());
      server.failures = 2;
      openRow('o1');
      slideTo('o1', 'x', 70);
      await vi.advanceTimersByTimeAsync(0);
      expect(statusEl().className).toContain('status-error');
      expect(mocks.setConfig).toHaveBeenCalledTimes(1);
      expect(server.store.overlays[0].x).toBe(50);
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS);
      expect(mocks.setConfig).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS);
      expect(mocks.setConfig).toHaveBeenCalledTimes(3);
      expect(server.store.overlays[0].x).toBe(70);
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS * 3);
      expect(mocks.setConfig).toHaveBeenCalledTimes(3);
    });

    it('例外で失敗しても再送されること', async () => {
      await boot(makeConfig());
      server.failures = 1;
      server.failMode = 'throw';
      vi.spyOn(console, 'error').mockImplementation(() => {});
      openRow('o1');
      slideTo('o1', 'x', 70);
      await vi.advanceTimersByTimeAsync(0);
      expect(statusEl().className).toContain('status-error');
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS);
      expect(server.store.overlays[0].x).toBe(70);
    });

    it('失敗が続くと上限回数で止まり、新しい変更で再送がやり直されること', async () => {
      await boot(makeConfig());
      server.failures = Infinity;
      openRow('o1');
      slideTo('o1', 'x', 70);
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS * (AUTO_SAVE_MAX_RETRIES + 3));
      expect(mocks.setConfig).toHaveBeenCalledTimes(1 + AUTO_SAVE_MAX_RETRIES);
      expect(statusEl().textContent).toContain('止めました');
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS * 5);
      expect(mocks.setConfig).toHaveBeenCalledTimes(1 + AUTO_SAVE_MAX_RETRIES);
      // 新しい変更でやり直す
      server.failures = 0;
      slideTo('o1', 'x', 71);
      await vi.advanceTimersByTimeAsync(0);
      expect(server.store.overlays[0].x).toBe(71);
    });

    it('保存ボタンは保留中の再送を取り消し、currentConfig 全体を送ること', async () => {
      await boot(makeConfig());
      server.failures = 1;
      openRow('o1');
      slideTo('o1', 'x', 70);
      await vi.advanceTimersByTimeAsync(0);
      mocks.setConfig.mockClear();
      await save();
      await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS * 3);
      expect(mocks.setConfig).toHaveBeenCalledTimes(1);
      expect(sent(0).images).toBeDefined();
      expect(server.store.overlays[0].x).toBe(70);
    });

    it('ウィンドウを閉じるとき、保留中の自動保存が送られること', async () => {
      await boot(makeConfig());
      openRow('o1');
      slideTo('o1', 'x', 60); // 即送信
      slideTo('o1', 'x', 90); // スロットル待ち
      expect(mocks.setConfig).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('beforeunload'));
      expect(mocks.setConfig).toHaveBeenCalledTimes(2);
      expect(sent(1).overlays![0].x).toBe(90);
      await vi.advanceTimersByTimeAsync(500);
      expect(mocks.setConfig).toHaveBeenCalledTimes(2);
    });
  });

  describe('CONFIG_UPDATED', () => {
    it('外部更新は全体に反映されること', async () => {
      await boot(makeConfig());
      externalUpdate({ ...makeConfig(), overlays: [], overlaysEnabled: false, threshold: 0.4 });
      expect(document.querySelectorAll('.overlay-item')).toHaveLength(0);
      expect((document.getElementById('toggle-overlays-enabled') as HTMLInputElement).checked).toBe(false);
      expect(thresholdSlider().value).toBe('0.4');
    });

    it('自分の書き込みでは通知が届かず、保存ボタンの処理中に編集した他タブの値が消えないこと', async () => {
      server.hold = true;
      await boot(makeConfig());
      (document.getElementById('save-button') as HTMLButtonElement).click();
      editThreshold('0.3'); // 保存の処理中に他タブを編集
      await release();
      expect(thresholdSlider().value).toBe('0.3');
      mocks.setConfig.mockClear();
      await save();
      expect(sent(0).threshold).toBe(0.3);
    });

    it('他タブに未保存の編集がある状態で、アイテム操作と応答が順不同に来ても編集が残ること', async () => {
      server.hold = true;
      await boot(makeConfig());
      editThreshold('0.3');
      openRow('o1');
      slideTo('o1', 'x', 60);
      // 応答の前に外部更新（他の値は保存済みのまま）が届く
      externalUpdate({ ...makeConfig(), overlays: [{ ...makeConfig().overlays[0], x: 60 }, makeConfig().overlays[1]] });
      slideTo('o1', 'x', 70);
      await release();
      await vi.advanceTimersByTimeAsync(200);
      await release();
      expect(server.store.overlays[0].x).toBe(70);
      expect(sliderOf('o1', 'x').value).toBe('70');
    });

    it('外部更新が届いても、未送信の変更があるアイテムタブは上書きされないこと', async () => {
      server.hold = true;
      await boot(makeConfig());
      openRow('o1');
      slideTo('o1', 'x', 60);
      externalUpdate({ ...makeConfig(), overlays: [], overlaysEnabled: false });
      expect(document.querySelectorAll('.overlay-item')).toHaveLength(2);
      await release();
      expect(server.store.overlays).toHaveLength(2);
    });
  });

  describe('保存ボタンの失敗', () => {
    it.each(['false', 'throw'] as const)(
      '未送信の変更がある状態で保存ボタンが失敗（%s）しても、自動保存が再送されて最終的に保存されること',
      async (mode) => {
        await boot(makeConfig());
        vi.spyOn(console, 'error').mockImplementation(() => {});
        openRow('o1');
        slideTo('o1', 'x', 60); // 即送信
        slideTo('o1', 'x', 90); // スロットル待ち（未送信）
        server.failures = 1;
        server.failMode = mode;
        (document.getElementById('save-button') as HTMLButtonElement).click();
        await vi.advanceTimersByTimeAsync(0);
        expect(statusEl().className).toContain('status-error');
        expect(server.store.overlays[0].x).toBe(60);
        await vi.advanceTimersByTimeAsync(AUTO_SAVE_RETRY_INTERVAL_MS);
        expect(server.store.overlays[0].x).toBe(90);
        expect(sliderOf('o1', 'x').value).toBe('90');
      }
    );
  });

  it('余白の切り替えは保存ボタンで canvasMargin が送られ、初期値が画面に渡ること', async () => {
    await boot({ ...makeConfig(), canvasMargin: 'wide' });
    const toggle = document.getElementById('toggle-canvas-margin') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(mocks.setConfig).not.toHaveBeenCalled(); // パラメータータブは保存ボタンで保存
    await save();
    expect(sent(0).canvasMargin).toBe('none');
  });

  it('回転の変更はアイテムタブの自動保存に乗り、外部更新の rotation 差分で画面が更新されること', async () => {
    await boot(makeConfig());
    openRow('o1');
    const slider = document.querySelector<HTMLInputElement>('.overlay-item[data-id="o1"] .overlay-range[data-field="rotation"]')!;
    slider.value = '45';
    slider.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.store.overlays[0].rotation).toBe(45);
    externalUpdate({ ...makeConfig(), overlays: [{ ...makeConfig().overlays[0], rotation: -30 }, makeConfig().overlays[1]], canvasMargin: 'wide' });
    const num = document.querySelector<HTMLInputElement>('.overlay-item[data-id="o1"] .overlay-number[data-field="rotation"]')!;
    expect(num.value).toBe('-30');
    expect((document.getElementById('toggle-canvas-margin') as HTMLInputElement).checked).toBe(true);
  });

  it('揺れとの同期の切り替えは自動保存で送られ、外部更新で followSway だけ違っても画面に反映されること', async () => {
    await boot(makeConfig());
    openRow('o1');
    const box = () =>
      document.querySelector<HTMLInputElement>('.overlay-item[data-id="o1"] .overlay-follow-sway')!;
    box().checked = false;
    box().dispatchEvent(new Event('change'));
    await vi.advanceTimersByTimeAsync(0);
    expect(sent(0).overlays?.[0].followSway).toBe(false);
    expect(server.store.overlays[0].followSway).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    externalUpdate(makeConfig()); // followSway だけが違う
    expect(box().checked).toBe(true);
  });

  it('キャラの行の移動は自動保存で送られ、外部更新で behindCharacter だけ違っても画面に反映されること', async () => {
    await boot(makeConfig());
    const listOrder = () =>
      Array.from(document.querySelector('.overlay-list')!.children).map((el) =>
        el.classList.contains('overlay-character-row') ? 'C' : (el as HTMLElement).dataset.id
      );
    expect(listOrder()).toEqual(['C', 'o1', 'o2']);
    (document.querySelector('.overlay-character-row .overlay-move-down') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(sent(0)).sort()).toEqual(['overlays', 'overlaysEnabled']);
    expect(server.store.overlays.map((o) => o.behindCharacter)).toEqual([true, false]);
    expect(listOrder()).toEqual(['o1', 'C', 'o2']);
    await vi.advanceTimersByTimeAsync(100);
    externalUpdate(makeConfig()); // behindCharacter だけが違う
    expect(listOrder()).toEqual(['C', 'o1', 'o2']);
  });

  it('overlays を持たない旧設定でも空で初期化され、DEFAULT_CONFIG.overlays は不変であること', async () => {
    const legacy = makeConfig() as Partial<AppConfig>;
    delete legacy.overlays;
    delete legacy.overlaysEnabled;
    await boot(legacy as AppConfig);
    expect(document.querySelectorAll('.overlay-item')).toHaveLength(0);
    expect(DEFAULT_CONFIG.overlays).toEqual([]);
  });
});
