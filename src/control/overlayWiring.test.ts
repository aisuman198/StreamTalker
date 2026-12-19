import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEFAULT_CONFIG } from '../shared/constants.js';
import type { AppConfig } from '../shared/types.js';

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
      { id: 'o1', src: '/items/hat.png', enabled: true },
      { id: 'o2', src: '/items/ribbon.png', enabled: true },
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

describe('control/index.ts と OverlayPicker の配線', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setConfig.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('アイテムタブに OverlayPicker が配置されること', async () => {
    await boot(makeConfig());
    const tab = document.getElementById('tab-items') as HTMLElement;
    expect(tab.querySelectorAll('.overlay-item')).toHaveLength(2);
  });

  it('1 件削除して保存すると setConfig に 1 件だけ渡ること', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await boot(makeConfig());
    (document.querySelector('.overlay-item .overlay-remove') as HTMLButtonElement).click();
    await save();
    const sent = mocks.setConfig.mock.calls[0][0] as Partial<AppConfig>;
    expect(sent.overlays).toEqual([{ id: 'o2', src: '/items/ribbon.png', enabled: true }]);
    vi.runAllTimers();
  });

  it('全体 OFF で保存すると overlaysEnabled: false が渡ること', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await boot(makeConfig());
    const toggle = document.getElementById('toggle-overlays-enabled') as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    await save();
    const sent = mocks.setConfig.mock.calls[0][0] as Partial<AppConfig>;
    expect(sent.overlaysEnabled).toBe(false);
    expect(sent.overlays).toHaveLength(2);
    vi.runAllTimers();
  });

  it('overlays を持たない旧設定でも空で初期化され、DEFAULT_CONFIG.overlays は不変であること', async () => {
    const legacy = makeConfig() as Partial<AppConfig>;
    delete legacy.overlays;
    delete legacy.overlaysEnabled;
    await boot(legacy as AppConfig);
    expect(document.querySelectorAll('.overlay-item')).toHaveLength(0);
    expect(DEFAULT_CONFIG.overlays).toEqual([]);
  });

  it('onConfigUpdated で OverlayPicker の表示が更新されること', async () => {
    await boot(makeConfig());
    const cb = mocks.onConfigUpdated.mock.calls[0][0] as (c: AppConfig) => void;
    cb({ ...makeConfig(), overlays: [], overlaysEnabled: false });
    expect(document.querySelectorAll('.overlay-item')).toHaveLength(0);
    expect((document.getElementById('toggle-overlays-enabled') as HTMLInputElement).checked).toBe(
      false
    );
  });
});
