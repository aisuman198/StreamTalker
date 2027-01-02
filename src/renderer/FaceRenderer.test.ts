import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FaceRenderer, swayOffset } from './FaceRenderer';
import type { ImageConfig, FaceState, OverlayItem } from '../shared/types';

// ------------------------------------------------------------------
// MockImage: Image要素のモック
// src セッターでタイマー経由 onload を発火させる
// ------------------------------------------------------------------
class MockImage {
  private _src = '';
  onload: (() => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  complete = false;

  get src() {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
    // 非同期で onload を発火（Promise.all が await できるように）
    setTimeout(() => {
      this.complete = true;
      this.onload?.();
    }, 0);
  }
}

// ------------------------------------------------------------------
// ヘルパー: テスト用の最小 ImageConfig を生成
// ------------------------------------------------------------------
const makeConfig = (overrides: Partial<ImageConfig> = {}): ImageConfig => ({
  'closed_open': 'closed_open.png',
  'open_open': 'open_open.png',
  ...overrides,
});

// ------------------------------------------------------------------
// ヘルパー: canvas と FaceRenderer を生成
// ------------------------------------------------------------------
const makeRenderer = () => {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  return { canvas, renderer: new FaceRenderer(canvas) };
};

// ------------------------------------------------------------------
// テストスイート
// ------------------------------------------------------------------
describe('FaceRenderer', () => {
  beforeEach(() => {
    vi.stubGlobal('Image', MockImage);
    // setup.ts で貼られた getContext モックを各テスト前にリセット
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
    } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  // ----------------------------------------------------------------
  // 1. コンストラクタのテスト
  // ----------------------------------------------------------------
  describe('constructor', () => {
    it('HTMLCanvasElement を渡すと正常に初期化されること', () => {
      expect(() => makeRenderer()).not.toThrow();
    });

    it('2Dコンテキストが取得できない Canvas を渡すとエラーをスローすること', () => {
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
      const canvas = document.createElement('canvas');
      expect(() => new FaceRenderer(canvas)).toThrow('Failed to get 2D context');
    });
  });

  // ----------------------------------------------------------------
  // 2. setImageConfig() のテスト
  // ----------------------------------------------------------------
  describe('setImageConfig()', () => {
    it('ImageConfig を設定すると内部の imageConfig が更新されること', async () => {
      const { renderer } = makeRenderer();
      const config = makeConfig();
      await renderer.setImageConfig(config);
      // imageConfig は private なので、副作用（プリロード後の draw 可能状態）で間接確認する
      // updateState を呼んで clearRect が呼ばれることで確認
      const ctx = HTMLCanvasElement.prototype.getContext('2d') as unknown as ReturnType<typeof vi.fn> & {
        clearRect: ReturnType<typeof vi.fn>;
      };
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(ctx.clearRect).toHaveBeenCalled();
    });

    it('画像プリロードが試みられること（Image src が設定されること）', async () => {
      const { renderer } = makeRenderer();
      const config = makeConfig();
      const setSrcSpy = vi.spyOn(MockImage.prototype, 'src', 'set');
      await renderer.setImageConfig(config);
      // closed_open.png と open_open.png の 2 枚分 src がセットされるはず
      expect(setSrcSpy).toHaveBeenCalledWith('closed_open.png');
      expect(setSrcSpy).toHaveBeenCalledWith('open_open.png');
    });
  });

  // ----------------------------------------------------------------
  // 2-2. toSrc(): ローカル絶対パスを /api/image URL に変換する
  // ----------------------------------------------------------------
  describe('toSrc() ローカルパスの変換', () => {
    /** setImageConfig 経由で closed_open に渡したパスが Image.src に何として渡るかを返す */
    const resolveSrc = async (localPath: string): Promise<string> => {
      const { renderer } = makeRenderer();
      const setSrcSpy = vi.spyOn(MockImage.prototype, 'src', 'set');
      await renderer.setImageConfig(makeConfig({ closed_open: localPath, open_open: 'http://example.com/x.png' }));
      const srcs = setSrcSpy.mock.calls.map(([v]) => v as string);
      setSrcSpy.mockRestore();
      return srcs.find((s) => s !== 'http://example.com/x.png')!;
    };

    /** /api/image URL の src パラメータを元のパスにデコードする（server.ts と同じ手順） */
    const decodeApiSrc = (url: string): string => {
      const parsed = new URL(url);
      expect(`${parsed.origin}${parsed.pathname}`).toBe('http://localhost:3000/api/image');
      const bin = atob(parsed.searchParams.get('src')!);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    };

    it.each([
      ['POSIX', '/Users/me/face.png'],
      ['ドライブレター（バックスラッシュ）', 'C:\\Users\\me\\face.png'],
      ['ドライブレター（スラッシュ）', 'C:/Users/me/face.png'],
      ['UNC', '\\\\server\\share\\face.png'],
      ['日本語を含む Windows パス', 'D:\\配信\\顔画像\\口開き.png'],
    ])('%s のパスが /api/image URL に変換され、元のパスに復元できること', async (_label, localPath) => {
      const src = await resolveSrc(localPath);
      expect(decodeApiSrc(src)).toBe(localPath);
    });

    it('HTTP / data URL や相対パスはそのまま渡されること', async () => {
      expect(await resolveSrc('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
      expect(await resolveSrc('face.png')).toBe('face.png');
    });
  });

  describe('setOverlays() の src 変換', () => {
    const overlaySrcs = async (paths: string[]): Promise<string[]> => {
      const { renderer } = makeRenderer();
      const spy = vi.spyOn(MockImage.prototype, 'src', 'set');
      await renderer.setOverlays(
        paths.map((src, i) => ({ id: `o${i}`, src, enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false })),
        true,
      );
      const srcs = spy.mock.calls.map(([v]) => v as string);
      spy.mockRestore();
      return srcs;
    };

    it.each([
      ['POSIX', '/path/to/item.png'],
      ['Windows', 'C:\\path\\item.png'],
    ])('%s の絶対パスは /api/image?src= URL になること', async (_label, p) => {
      const srcs = await overlaySrcs([p]);
      expect(srcs).toHaveLength(1);
      expect(srcs[0]).toContain('/api/image?src=');
    });

    it('http(s) URL はそのままの src になること', async () => {
      const srcs = await overlaySrcs(['http://example.com/a.png', 'https://example.com/b.png']);
      expect(srcs).toEqual(['http://example.com/a.png', 'https://example.com/b.png']);
    });
  });

  // ----------------------------------------------------------------
  // 3. updateState() のテスト
  // ----------------------------------------------------------------
  describe('updateState()', () => {
    it('同じ FaceState を連続して渡すと再描画されないこと（clearRect が 1 回のみ）', async () => {
      const { canvas, renderer } = makeRenderer();
      await renderer.setImageConfig(makeConfig());
      const ctx = canvas.getContext('2d') as unknown as { clearRect: ReturnType<typeof vi.fn> };

      const state: FaceState = { mouth: 'open', eye: 'open' };
      renderer.updateState(state);
      renderer.updateState(state); // 同じ状態を再度渡す
      // 最初の 1 回だけ clearRect が呼ばれるはず
      expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    });

    it('異なる FaceState を渡すと再描画されること（clearRect が複数回）', async () => {
      const { canvas, renderer } = makeRenderer();
      await renderer.setImageConfig(makeConfig());
      const ctx = canvas.getContext('2d') as unknown as { clearRect: ReturnType<typeof vi.fn> };

      renderer.updateState({ mouth: 'open', eye: 'open' });
      renderer.updateState({ mouth: 'closed', eye: 'open' }); // mouth が変化
      expect(ctx.clearRect).toHaveBeenCalledTimes(2);
    });
  });

  // ----------------------------------------------------------------
  // 4. resolveImageUrl() のフォールバックテスト（間接的）
  // ----------------------------------------------------------------
  describe('resolveImageUrl() フォールバック', () => {
    it("'half_closed' が設定されていない場合、'half_open' の画像にフォールバックされること", async () => {
      const { canvas, renderer } = makeRenderer();
      const config = makeConfig({ 'half_open': 'half_open.png' }); // half_closed は未設定
      await renderer.setImageConfig(config);

      // imageCache に 'half_open.png' を完了済みとして登録するため、
      // MockImage の onload が発火するまで待機する
      await new Promise(resolve => setTimeout(resolve, 10));

      const ctx = canvas.getContext('2d') as unknown as {
        clearRect: ReturnType<typeof vi.fn>;
        drawImage: ReturnType<typeof vi.fn>;
      };

      renderer.updateState({ mouth: 'half', eye: 'closed' });
      // フォールバック順: half_closed → half_open → closed_closed → closed_open
      // half_open.png がキャッシュ済みであれば drawImage が呼ばれる
      expect(ctx.drawImage).toHaveBeenCalled();
    });

    it("'closed_open' のみ設定した場合、全パターンが 'closed_open' にフォールバックされること", async () => {
      // closed_open と open_open は必須なので最小構成で確認
      const { canvas, renderer } = makeRenderer();
      const config: ImageConfig = {
        'closed_open': 'closed_open.png',
        'open_open': 'open_open.png',
      };
      await renderer.setImageConfig(config);
      await new Promise(resolve => setTimeout(resolve, 10));

      const ctx = canvas.getContext('2d') as unknown as {
        clearRect: ReturnType<typeof vi.fn>;
        drawImage: ReturnType<typeof vi.fn>;
      };

      // half_closed → half_open → closed_closed → closed_open の順でフォールバック
      // 最終的に closed_open.png が使われる
      renderer.updateState({ mouth: 'half', eye: 'closed' });
      expect(ctx.drawImage).toHaveBeenCalled();
    });
  });

  // ----------------------------------------------------------------
  // 上下揺れ setSway() のテスト
  // ----------------------------------------------------------------
  describe('setSway()', () => {
    it('振れ幅は Canvas の高さに対する % で drawImage の Y 座標がずれること', async () => {
      const { canvas, renderer } = makeRenderer();
      await renderer.setImageConfig(makeConfig());
      await new Promise(resolve => setTimeout(resolve, 10));
      const ctx = canvas.getContext('2d') as unknown as { drawImage: ReturnType<typeof vi.fn> };

      // 周期 2000ms の中間（1000ms）で振れ幅いっぱいまで下がる
      // Canvas の高さ 480px の 5% = 24px
      vi.spyOn(performance, 'now').mockReturnValue(1000);
      renderer.setSway(5, 2000);
      renderer.updateState({ mouth: 'closed', eye: 'open' });

      const lastCall = ctx.drawImage.mock.calls.at(-1)!;
      expect(lastCall[2]).toBeCloseTo(24);
      vi.mocked(performance.now).mockRestore();
    });
  });

  // ----------------------------------------------------------------
  // 5. setBackgroundColor() のテスト
  // ----------------------------------------------------------------
  describe('setBackgroundColor()', () => {
    it('デフォルトの背景色が #00FF00 であり draw() で fillRect が呼ばれること', async () => {
      const { canvas, renderer } = makeRenderer();
      renderer.setTransparentBackground(false);
      await renderer.setImageConfig(makeConfig());
      await new Promise(resolve => setTimeout(resolve, 10));

      const ctx = canvas.getContext('2d') as unknown as {
        clearRect: ReturnType<typeof vi.fn>;
        fillRect: ReturnType<typeof vi.fn>;
        fillStyle: string;
      };

      renderer.updateState({ mouth: 'closed', eye: 'open' });

      expect(ctx.fillRect).toHaveBeenCalled();
      expect(ctx.fillStyle).toBe('#00FF00');
    });

    it('setBackgroundColor() で色を変更すると fillStyle に反映されること', async () => {
      const { canvas, renderer } = makeRenderer();
      renderer.setTransparentBackground(false);
      await renderer.setImageConfig(makeConfig());
      await new Promise(resolve => setTimeout(resolve, 10));

      renderer.updateState({ mouth: 'closed', eye: 'open' });

      const ctx = canvas.getContext('2d') as unknown as {
        fillRect: ReturnType<typeof vi.fn>;
        fillStyle: string;
      };

      renderer.setBackgroundColor('#0000FF');
      expect(ctx.fillStyle).toBe('#0000FF');
      expect(ctx.fillRect).toHaveBeenCalled();
    });

    it('setBackgroundColor() を呼ぶと即座に再描画されること（fillRect が追加で呼ばれる）', async () => {
      const { canvas, renderer } = makeRenderer();
      renderer.setTransparentBackground(false);
      await renderer.setImageConfig(makeConfig());
      await new Promise(resolve => setTimeout(resolve, 10));

      renderer.updateState({ mouth: 'closed', eye: 'open' });

      const ctx = canvas.getContext('2d') as unknown as {
        fillRect: ReturnType<typeof vi.fn>;
      };

      const countBefore = ctx.fillRect.mock.calls.length;
      renderer.setBackgroundColor('#FF0000');
      expect(ctx.fillRect.mock.calls.length).toBeGreaterThan(countBefore);
    });
  });

  describe('setTransparentBackground()', () => {
    it('true のとき clearRect のみで fillRect が呼ばれないこと', async () => {
      const { canvas, renderer } = makeRenderer();
      await renderer.setImageConfig(makeConfig());
      await new Promise(resolve => setTimeout(resolve, 10));
      renderer.setTransparentBackground(true);
      const ctx = canvas.getContext('2d') as unknown as {
        clearRect: ReturnType<typeof vi.fn>;
        fillRect: ReturnType<typeof vi.fn>;
      };
      ctx.clearRect.mockClear();
      ctx.fillRect.mockClear();
      renderer.updateState({ mouth: 'open', eye: 'open' });
      expect(ctx.clearRect).toHaveBeenCalled();
      expect(ctx.fillRect).not.toHaveBeenCalled();
    });

    it('false のとき backgroundColor で fillRect されること', async () => {
      const { canvas, renderer } = makeRenderer();
      await renderer.setImageConfig(makeConfig());
      await new Promise(resolve => setTimeout(resolve, 10));
      const ctx = canvas.getContext('2d') as unknown as {
        fillRect: ReturnType<typeof vi.fn>;
        fillStyle: string;
      };
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      renderer.setBackgroundColor('#123456');
      renderer.setTransparentBackground(false);
      expect(ctx.fillRect).toHaveBeenCalled();
      expect(ctx.fillStyle).toBe('#123456');
    });
  });

  // ----------------------------------------------------------------
  // 6. showError() のテスト
  // ----------------------------------------------------------------
  describe('showError()', () => {
    it('fillText でエラーメッセージが描画されること', () => {
      const { canvas, renderer } = makeRenderer();
      renderer.setTransparentBackground(false);
      const ctx = canvas.getContext('2d') as unknown as {
        clearRect: ReturnType<typeof vi.fn>;
        fillRect: ReturnType<typeof vi.fn>;
        fillText: ReturnType<typeof vi.fn>;
      };

      renderer.showError('マイクの許可が必要です');

      expect(ctx.clearRect).toHaveBeenCalled();
      expect(ctx.fillRect).toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalledWith(
        'マイクの許可が必要です',
        expect.any(Number),
        expect.any(Number),
      );
    });

    it('setImageConfig なしでも showError が呼べること', () => {
      const { renderer } = makeRenderer();
      expect(() => renderer.showError('テストエラー')).not.toThrow();
    });
  });

  // ----------------------------------------------------------------
  // 7. setDebugInfo() のテスト
  // ----------------------------------------------------------------
  describe('setDebugInfo()', () => {
    const makeDebugInfo = () => ({
      volume: 0.25,
      threshold: 0.15,
      audioContextState: 'running',
      mouthState: 'open',
      eyeState: 'open',
      speaking: true,
    });

    it('setDebugInfo() を呼ぶと fillText でデバッグ情報が描画されること', async () => {
      const { canvas, renderer } = makeRenderer();
      await renderer.setImageConfig(makeConfig());
      await new Promise(resolve => setTimeout(resolve, 10));
      renderer.updateState({ mouth: 'open', eye: 'open' });

      const ctx = canvas.getContext('2d') as unknown as { fillText: ReturnType<typeof vi.fn> };
      renderer.setDebugInfo(makeDebugInfo());
      expect(ctx.fillText).toHaveBeenCalled();
    });

    it('imageConfig 未設定でも setDebugInfo() が描画を行うこと', () => {
      const { canvas, renderer } = makeRenderer();
      const ctx = canvas.getContext('2d') as unknown as {
        fillRect: ReturnType<typeof vi.fn>;
        fillText: ReturnType<typeof vi.fn>;
      };
      renderer.setDebugInfo(makeDebugInfo());
      expect(ctx.fillRect).toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalled();
    });
  });

  // ----------------------------------------------------------------
  // 8. startLoop() / stopLoop() のテスト
  // ----------------------------------------------------------------
  describe('startLoop() / stopLoop()', () => {
    it('startLoop() 後に stopLoop() を呼んでもエラーにならないこと', () => {
      const { renderer } = makeRenderer();
      expect(() => {
        renderer.startLoop();
        renderer.stopLoop();
      }).not.toThrow();
    });

    it('stopLoop() を startLoop() なしで呼んでもエラーにならないこと', () => {
      const { renderer } = makeRenderer();
      expect(() => {
        renderer.stopLoop();
      }).not.toThrow();
    });

    it('startLoop() を複数回呼んでも stopLoop() でエラーにならないこと', () => {
      const { renderer } = makeRenderer();
      expect(() => {
        renderer.startLoop();
        renderer.startLoop(); // 二重呼び出し
        renderer.stopLoop();
      }).not.toThrow();
    });
  });
});

describe('swayOffset', () => {
  it('周期の始点と終点で 0、中間で振幅に達する', () => {
    expect(swayOffset(0, 6, 3000)).toBeCloseTo(0);
    expect(swayOffset(1500, 6, 3000)).toBeCloseTo(6);
    expect(swayOffset(3000, 6, 3000)).toBeCloseTo(0);
  });

  it('線形ではなくイージングがかかる（端付近の移動量が中間より小さい）', () => {
    const nearEdge = swayOffset(150, 6, 3000) - swayOffset(0, 6, 3000);
    const nearMid = swayOffset(750, 6, 3000) - swayOffset(600, 6, 3000);
    expect(nearEdge).toBeLessThan(nearMid);
  });

  it('振れ幅 0 または周期 0 以下なら揺れない', () => {
    expect(swayOffset(1500, 0, 3000)).toBe(0);
    expect(swayOffset(1500, 6, 0)).toBe(0);
  });

  it('常に 0〜振幅の範囲に収まる', () => {
    for (let t = 0; t < 6000; t += 37) {
      const y = swayOffset(t, 6, 3000);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(6);
    }
  });
});

// ------------------------------------------------------------------
// 装飾アイテム（オーバーレイ）のテスト
// ------------------------------------------------------------------
describe('FaceRenderer overlays', () => {
  let createdImages: string[];

  // 読み込み失敗する src（'broken' を含む）を再現する MockImage
  class OverlayMockImage {
    private _src = '';
    onload: (() => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;
    complete = false;
    constructor() {
      createdImages.push('new');
    }
    get src() {
      return this._src;
    }
    set src(value: string) {
      this._src = value;
      setTimeout(() => {
        if (value.includes('broken')) {
          this.onerror?.(new Error('fail'));
        } else {
          this.complete = true;
          this.onload?.();
        }
      }, 0);
    }
  }

  type DrawCall = [{ src: string }, number, number, number, number];
  const items = (...defs: [string, boolean?][]): OverlayItem[] =>
    defs.map(([src, enabled = true], i) => ({ id: `id-${i}`, src, enabled, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }));

  const setup = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const renderer = new FaceRenderer(canvas);
    const ctx = canvas.getContext('2d') as unknown as { drawImage: ReturnType<typeof vi.fn> };
    await renderer.setImageConfig({ 'closed_open': 'face_closed.png', 'open_open': 'face_open.png' });
    return { canvas, renderer, ctx };
  };
  const srcs = (ctx: { drawImage: ReturnType<typeof vi.fn> }): string[] =>
    (ctx.drawImage.mock.calls as unknown as DrawCall[]).map(c => c[0].src);

  beforeEach(() => {
    createdImages = [];
    vi.stubGlobal('Image', OverlayMockImage);
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
    } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('enabled=false も含めて全件プリロードされること', async () => {
    const { renderer } = await setup();
    createdImages.length = 0;
    await renderer.setOverlays(items(['a.png'], ['b.png', false]), true);
    expect(createdImages).toHaveLength(2);
  });

  it('顔の後にオーバーレイが描かれ、顔と同じ y・x=0・W×H であること', async () => {
    const { renderer, ctx } = await setup();
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    renderer.setSway(5, 2000);
    await renderer.setOverlays(items(['a.png']), true);
    ctx.drawImage.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(srcs(ctx)).toEqual(['face_closed.png', 'a.png']);
    const calls = ctx.drawImage.mock.calls as unknown as DrawCall[];
    expect(calls[0][2]).toBeCloseTo(24);
    expect(calls[1].slice(1)).toEqual(calls[0].slice(1));
    expect(calls[1][1]).toBe(0);
    expect(calls[1][3]).toBe(640);
    expect(calls[1][4]).toBe(480);
  });

  it('個別 enabled=false のアイテムは描かれないこと', async () => {
    const { renderer, ctx } = await setup();
    await renderer.setOverlays(items(['a.png', false], ['b.png']), true);
    ctx.drawImage.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(srcs(ctx)).toEqual(['face_closed.png', 'b.png']);
  });

  it('overlaysEnabled=false なら顔のみ描かれること', async () => {
    const { renderer, ctx } = await setup();
    await renderer.setOverlays(items(['a.png']), false);
    ctx.drawImage.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(srcs(ctx)).toEqual(['face_closed.png']);
  });

  it('配列順が描画順になること', async () => {
    const { renderer, ctx } = await setup();
    await renderer.setOverlays(items(['c.png'], ['a.png'], ['b.png']), true);
    ctx.drawImage.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(srcs(ctx)).toEqual(['face_closed.png', 'c.png', 'a.png', 'b.png']);
  });

  it('壊れた画像があっても reject せず、そのアイテムだけスキップされること', async () => {
    const { renderer, ctx } = await setup();
    await expect(renderer.setOverlays(items(['broken.png'], ['ok.png']), true)).resolves.toBeUndefined();
    ctx.drawImage.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(srcs(ctx)).toEqual(['face_closed.png', 'ok.png']);
  });

  it('mouth・eye が変わってもオーバーレイの描画引数は変わらないこと', async () => {
    const { renderer, ctx } = await setup();
    vi.spyOn(performance, 'now').mockReturnValue(500);
    await renderer.setOverlays(items(['a.png']), true);
    ctx.drawImage.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    renderer.updateState({ mouth: 'open', eye: 'open' });
    const calls = (ctx.drawImage.mock.calls as unknown as DrawCall[]).filter(c => c[0].src === 'a.png');
    expect(calls).toHaveLength(2);
    expect(calls[1].slice(1)).toEqual(calls[0].slice(1));
  });

  it('state 未設定ならオーバーレイも描かれないこと', async () => {
    const { renderer, ctx } = await setup();
    await renderer.setOverlays(items(['a.png']), true);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('顔画像が未ロード・失敗ならオーバーレイも描かれないこと', async () => {
    const canvas = document.createElement('canvas');
    const renderer = new FaceRenderer(canvas);
    const ctx = canvas.getContext('2d') as unknown as { drawImage: ReturnType<typeof vi.fn> };
    await renderer.setImageConfig({ 'closed_open': 'broken_face.png', 'open_open': 'broken_face2.png' });
    await renderer.setOverlays(items(['a.png']), true);
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('同じ items の再設定で Image 生成が増えないこと', async () => {
    const { renderer } = await setup();
    await renderer.setOverlays(items(['a.png'], ['b.png']), true);
    const count = createdImages.length;
    await renderer.setOverlays(items(['a.png'], ['b.png']), true);
    expect(createdImages).toHaveLength(count);
  });

  it('setOverlays([]) 後はオーバーレイが描かれないこと', async () => {
    const { renderer, ctx } = await setup();
    await renderer.setOverlays(items(['a.png']), true);
    await renderer.setOverlays([], true);
    ctx.drawImage.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(srcs(ctx)).toEqual(['face_closed.png']);
  });

  describe('配置 (x / y / scale)', () => {
    // natural サイズを src 名から決める MockImage（例: 'face_closed.png' = 1000x2000）
    const sizes: Record<string, [number, number]> = {};
    class SizedMockImage {
      private _src = '';
      onload: (() => void) | null = null;
      onerror: ((err: unknown) => void) | null = null;
      complete = false;
      naturalWidth = 0;
      naturalHeight = 0;
      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        const key = Object.keys(sizes).find(k => value.includes(k));
        if (key) [this.naturalWidth, this.naturalHeight] = sizes[key];
        setTimeout(() => {
          this.complete = true;
          this.onload?.();
        }, 0);
      }
    }
    const placed = (src: string, p: Partial<OverlayItem> = {}): OverlayItem => ({
      id: src, src, enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false, ...p,
    });
    const overlayCall = (ctx: { drawImage: ReturnType<typeof vi.fn> }, name: string): number[] => {
      const calls = (ctx.drawImage.mock.calls as unknown as DrawCall[]).filter(c => c[0].src === name);
      return calls[calls.length - 1].slice(1) as number[];
    };

    beforeEach(() => {
      for (const k of Object.keys(sizes)) delete sizes[k];
      sizes['face_closed'] = [1000, 2000];
      sizes['face_open'] = [500, 500];
      vi.stubGlobal('Image', SizedMockImage);
      vi.spyOn(performance, 'now').mockReturnValue(0);
    });

    it('同寸画像 × 既定値は (0, offsetY, W, H) と一致すること', async () => {
      sizes['full'] = [1000, 2000];
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('full.png')], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(overlayCall(ctx, 'full.png')).toEqual([0, 0, 640, 480]);
    });

    it('小さい素材は位置・倍率に従って中心基準で描かれること', async () => {
      sizes['small'] = [100, 200];
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('small.png', { x: 25, y: 75, scale: 200, rotation: 0 })], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      // sx = 0.64, sy = 0.24, w = 100*2*0.64 = 128, h = 200*2*0.24 = 96, cx = 160, cy = 360
      const [x, y, w, h] = overlayCall(ctx, 'small.png');
      expect(w).toBeCloseTo(128);
      expect(h).toBeCloseTo(96);
      expect(x).toBeCloseTo(160 - 64);
      expect(y).toBeCloseTo(360 - 48);
    });

    it('canvas が基準画像と異なる比率でも基準画像比で縮尺されること', async () => {
      sizes['sq'] = [1000, 1000];
      const { canvas, renderer, ctx } = await setup();
      canvas.width = 500;
      canvas.height = 1000;
      await renderer.setOverlays([placed('sq.png')], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      // sx = 0.5, sy = 0.5 → w = 500, h = 500, 中心 (250, 500)
      expect(overlayCall(ctx, 'sq.png')).toEqual([0, 250, 500, 500]);
    });

    it('sway の offsetY が縦位置に加算されること', async () => {
      sizes['full'] = [1000, 2000];
      const { renderer, ctx } = await setup();
      vi.spyOn(performance, 'now').mockReturnValue(1000);
      renderer.setSway(5, 2000);
      await renderer.setOverlays([placed('full.png')], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      const [, y, , h] = overlayCall(ctx, 'full.png');
      expect(y).toBeCloseTo(24);
      expect(h).toBe(480);
    });

    it('素材の natural サイズが不明なら従来の全面描画にフォールバックすること', async () => {
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('unknown.png', { x: 10, y: 10, scale: 50, rotation: 0 })], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(overlayCall(ctx, 'unknown.png')).toEqual([0, 0, 640, 480]);
    });

    it('基準画像の natural サイズが不明なら全面描画にフォールバックすること', async () => {
      sizes['face_closed'] = [0, 0];
      sizes['face_open'] = [0, 0];
      sizes['small'] = [100, 200];
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('small.png', { scale: 50, rotation: 0 })], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(overlayCall(ctx, 'small.png')).toEqual([0, 0, 640, 480]);
    });

    it('基準は closed_open で、口・目の切り替えで変わらないこと', async () => {
      sizes['small'] = [100, 200];
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('small.png')], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      const a = overlayCall(ctx, 'small.png');
      renderer.updateState({ mouth: 'open', eye: 'open' }); // 顔は 500x500 の open_open
      const b = overlayCall(ctx, 'small.png');
      expect(b).toEqual(a);
      expect(b[2]).toBeCloseTo(100 * 0.64);
    });
  });

  describe('表示枠の余白 (canvasMargin) と回転 (rotation)', () => {
    // natural サイズを src 名から決める MockImage（face_closed = 1000x2000）
    const sizes: Record<string, [number, number]> = {};
    class SizedMockImage {
      private _src = '';
      onload: (() => void) | null = null;
      onerror: ((err: unknown) => void) | null = null;
      complete = false;
      naturalWidth = 0;
      naturalHeight = 0;
      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        const key = Object.keys(sizes).find(k => value.includes(k));
        if (key) [this.naturalWidth, this.naturalHeight] = sizes[key];
        setTimeout(() => {
          this.complete = true;
          this.onload?.();
        }, 0);
      }
    }
    type FullCtx = {
      drawImage: ReturnType<typeof vi.fn>;
      save: ReturnType<typeof vi.fn>;
      restore: ReturnType<typeof vi.fn>;
      translate: ReturnType<typeof vi.fn>;
      rotate: ReturnType<typeof vi.fn>;
    };
    const placed = (src: string, p: Partial<OverlayItem> = {}): OverlayItem => ({
      id: src, src, enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false, ...p,
    });
    const callOf = (ctx: FullCtx, name: string): number[] => {
      const calls = (ctx.drawImage.mock.calls as unknown as DrawCall[]).filter(c => c[0].src === name);
      return calls[calls.length - 1].slice(1) as number[];
    };

    beforeEach(() => {
      for (const k of Object.keys(sizes)) delete sizes[k];
      sizes['face_closed'] = [1000, 2000];
      sizes['face_open'] = [1000, 2000];
      sizes['small'] = [100, 200];
      vi.stubGlobal('Image', SizedMockImage);
      vi.spyOn(performance, 'now').mockReturnValue(0);
    });

    it("'none'（既定）では顔・アイテムとも従来と同じ引数で描かれること", async () => {
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('small.png', { x: 25, y: 75, scale: 200 })], true);
      renderer.setCanvasMargin('none');
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(callOf(ctx as unknown as FullCtx, 'face_closed.png')).toEqual([0, 0, 640, 480]);
      // sx = 0.64, sy = 0.24, w = 128, h = 96, 中心 (160, 360)
      const [x, y, w, h] = callOf(ctx as unknown as FullCtx, 'small.png');
      expect(x).toBeCloseTo(96);
      expect(y).toBeCloseTo(312);
      expect(w).toBeCloseTo(128);
      expect(h).toBeCloseTo(96);
    });

    it("'wide' では顔がキャンバス中央に幅・高さとも 1/2 で描かれること", async () => {
      const { renderer, ctx } = await setup();
      renderer.setCanvasMargin('wide');
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(callOf(ctx as unknown as FullCtx, 'face_closed.png')).toEqual([160, 120, 320, 240]);
    });

    it("'wide' ではアイテムの位置・大きさが faceRect 基準になること", async () => {
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('small.png', { x: 25, y: 75, scale: 200 })], true);
      renderer.setCanvasMargin('wide');
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      // faceRect = (160, 120, 320, 240)。w = 100*2*0.32 = 64, h = 200*2*0.12 = 48, cx = 240, cy = 300
      const [x, y, w, h] = callOf(ctx as unknown as FullCtx, 'small.png');
      expect(w).toBeCloseTo(64);
      expect(h).toBeCloseTo(48);
      expect(x).toBeCloseTo(240 - 32);
      expect(y).toBeCloseTo(300 - 24);
    });

    it("'wide' で x / y が範囲端（-50 / 150）でもアイテムの中心がキャンバス内に入ること", async () => {
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('small.png', { x: -50, y: 150 })], true);
      renderer.setCanvasMargin('wide');
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      const [x, y, w, h] = callOf(ctx as unknown as FullCtx, 'small.png');
      expect(x + w / 2).toBeCloseTo(0);
      expect(y + h / 2).toBeCloseTo(480);
    });

    it("'wide' で素材サイズ不明なら faceRect 全面にフォールバックすること", async () => {
      const { renderer, ctx } = await setup();
      await renderer.setOverlays([placed('unknown.png')], true);
      renderer.setCanvasMargin('wide');
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(callOf(ctx as unknown as FullCtx, 'unknown.png')).toEqual([160, 120, 320, 240]);
    });

    it('sway の振れ幅は faceRect の高さ基準であること', async () => {
      const { renderer, ctx } = await setup();
      vi.spyOn(performance, 'now').mockReturnValue(1000);
      renderer.setSway(5, 2000);
      renderer.setCanvasMargin('wide');
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      // faceRect の高さ 240px の 5% = 12px（'none' では 480px の 5% = 24px）
      expect(callOf(ctx as unknown as FullCtx, 'face_closed.png')[1]).toBeCloseTo(120 + 12);
    });

    it('rotation != 0 で save → translate(中心) → rotate(ラジアン) → 中心基準の drawImage → restore の順に呼ばれること', async () => {
      const { renderer, ctx } = await setup();
      const c = ctx as unknown as FullCtx;
      await renderer.setOverlays([placed('small.png', { rotation: 90 })], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      // 'none': w = 100*0.64 = 64, h = 200*0.24 = 48, 中心 (320, 240)
      expect(c.save).toHaveBeenCalledTimes(1);
      expect(c.restore).toHaveBeenCalledTimes(1);
      expect(c.translate).toHaveBeenLastCalledWith(320, 240);
      expect(c.rotate).toHaveBeenLastCalledWith(Math.PI / 2);
      const [x, y, w, h] = callOf(c, 'small.png');
      expect(x).toBeCloseTo(-32);
      expect(y).toBeCloseTo(-24);
      expect(w).toBeCloseTo(64);
      expect(h).toBeCloseTo(48);
      const order = [c.save, c.translate, c.rotate, c.restore].map(f => f.mock.invocationCallOrder[0]);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('全部手前で回転ありなら、顔の後にアイテムごとに save → translate → rotate → drawImage → restore の順で呼ばれること', async () => {
      const { renderer, ctx } = await setup();
      const c = ctx as unknown as FullCtx;
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      await renderer.setOverlays(
        [placed('small.png', { rotation: 90 }), placed('small2.png', { rotation: -45 })],
        true,
      );
      for (const f of [c.drawImage, c.save, c.translate, c.rotate, c.restore]) f.mockClear();
      renderer.updateState({ mouth: 'open', eye: 'open' });
      const order = (['save', 'translate', 'rotate', 'drawImage', 'restore'] as const)
        .flatMap(name => c[name].mock.invocationCallOrder.map((at, i) => ({
          at,
          label: name === 'drawImage' ? `drawImage:${(c.drawImage.mock.calls[i] as unknown as DrawCall)[0].src}` : name,
        })))
        .sort((a, b) => a.at - b.at)
        .map(call => call.label);
      expect(order).toEqual([
        'drawImage:face_open.png',
        'save', 'translate', 'rotate', 'drawImage:small.png', 'restore',
        'save', 'translate', 'rotate', 'drawImage:small2.png', 'restore',
      ]);
    });

    it('負の角度は負のラジアンで回り、wide では中心が faceRect 基準になること', async () => {
      const { renderer, ctx } = await setup();
      const c = ctx as unknown as FullCtx;
      await renderer.setOverlays([placed('small.png', { rotation: -45, x: 25, y: 75 })], true);
      renderer.setCanvasMargin('wide');
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(c.rotate).toHaveBeenLastCalledWith((-45 * Math.PI) / 180);
      expect(c.translate).toHaveBeenLastCalledWith(240, 300);
    });

    it('後ろのアイテムも回転・wide・followSway を反映し、顔より前に描かれること', async () => {
      const { renderer, ctx } = await setup();
      const c = ctx as unknown as FullCtx;
      vi.spyOn(performance, 'now').mockReturnValue(1000);
      renderer.setSway(5, 2000);
      renderer.setCanvasMargin('wide');
      await renderer.setOverlays([placed('small.png', { rotation: 90, behindCharacter: true })], true);
      c.drawImage.mockClear();
      c.translate.mockClear();
      c.rotate.mockClear();
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      // faceRect = (160, 120, 320, 240)、offsetY = 12
      expect(c.translate.mock.calls).toEqual([[320, 252]]);
      expect(c.rotate).toHaveBeenCalledWith(Math.PI / 2);
      expect((c.drawImage.mock.calls as unknown as DrawCall[]).map(call => call[0].src)).toEqual([
        'small.png',
        'face_closed.png',
      ]);
    });

    describe('縦の揺れとの同期 (followSway)', () => {
      // 振れ幅 5% / 周期 2000ms / t = 1000ms → offsetY は faceRect の高さの 5%（'none' で 24px）
      const sway = async (items: OverlayItem[]) => {
        const { renderer, ctx } = await setup();
        vi.spyOn(performance, 'now').mockReturnValue(1000);
        renderer.setSway(5, 2000);
        await renderer.setOverlays(items, true);
        return { renderer, ctx: ctx as unknown as FullCtx };
      };

      it('true は offsetY 込み、false は offsetY なしで描き、顔は揺れること', async () => {
        sizes['fixed'] = [100, 200];
        const { renderer, ctx } = await sway([placed('small.png'), placed('fixed.png', { followSway: false })]);
        renderer.updateState({ mouth: 'closed', eye: 'open' });
        expect(callOf(ctx, 'face_closed.png')[1]).toBeCloseTo(24);
        // w = 64, h = 48, 中心 (320, 240)
        expect(callOf(ctx, 'small.png')).toEqual([288, 240, 64, 48]);
        expect(callOf(ctx, 'fixed.png')).toEqual([288, 216, 64, 48]);
      });

      it('回転ありでは translate の cy に反映されること', async () => {
        const { renderer, ctx } = await sway([
          placed('small.png', { rotation: 90 }),
          placed('small.png', { id: 'fixed', rotation: 90, followSway: false }),
        ]);
        ctx.translate.mockClear();
        renderer.updateState({ mouth: 'closed', eye: 'open' });
        expect(ctx.translate.mock.calls).toEqual([[320, 264], [320, 240]]);
      });

      it('素材サイズ不明のフォールバック描画にも反映されること', async () => {
        const { renderer, ctx } = await sway([
          placed('unknown.png'),
          placed('other.png', { followSway: false }),
        ]);
        renderer.updateState({ mouth: 'closed', eye: 'open' });
        expect(callOf(ctx, 'unknown.png')).toEqual([0, 24, 640, 480]);
        expect(callOf(ctx, 'other.png')).toEqual([0, 0, 640, 480]);
      });

      it("'wide' で false のアイテムは faceRect 基準の位置のまま揺れないこと", async () => {
        const { renderer, ctx } = await sway([placed('small.png', { followSway: false })]);
        renderer.setCanvasMargin('wide');
        renderer.updateState({ mouth: 'closed', eye: 'open' });
        // faceRect = (160, 120, 320, 240)。w = 32, h = 24, 中心 (320, 240)
        expect(callOf(ctx, 'small.png')).toEqual([304, 228, 32, 24]);
      });
    });

    it('rotation = 0 では save / translate / rotate / restore が呼ばれないこと', async () => {
      const { renderer, ctx } = await setup();
      const c = ctx as unknown as FullCtx;
      await renderer.setOverlays([placed('small.png')], true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(c.save).not.toHaveBeenCalled();
      expect(c.translate).not.toHaveBeenCalled();
      expect(c.rotate).not.toHaveBeenCalled();
      expect(c.restore).not.toHaveBeenCalled();
    });
  });

  describe('キャラ本体との重なり順 (behindCharacter)', () => {
    const behind = (list: OverlayItem[], ...srcNames: string[]) =>
      list.map((o) => ({ ...o, behindCharacter: srcNames.includes(o.src) }));

    it('後ろのアイテム → 顔 → 手前のアイテムの順に描かれること', async () => {
      const { renderer, ctx } = await setup();
      await renderer.setOverlays(behind(items(['a.png'], ['b.png'], ['c.png'], ['d.png']), 'a.png', 'b.png'), true);
      ctx.drawImage.mockClear();
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(srcs(ctx)).toEqual(['a.png', 'b.png', 'face_closed.png', 'c.png', 'd.png']);
    });

    it('全部手前なら顔の後に配列順で描かれ、後ろに置いても描画引数は変わらないこと', async () => {
      const { renderer, ctx } = await setup();
      vi.spyOn(performance, 'now').mockReturnValue(500);
      const list = items(['a.png'], ['b.png']);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      ctx.drawImage.mockClear();
      await renderer.setOverlays(list, true);
      expect(srcs(ctx)).toEqual(['face_closed.png', 'a.png', 'b.png']);
      const frontArgs = ctx.drawImage.mock.calls.map((c) => c.slice(1));
      ctx.drawImage.mockClear();
      await renderer.setOverlays(behind(list, 'a.png', 'b.png'), true);
      expect(srcs(ctx)).toEqual(['a.png', 'b.png', 'face_closed.png']);
      expect(ctx.drawImage.mock.calls.map((c) => c.slice(1))).toEqual([frontArgs[1], frontArgs[2], frontArgs[0]]);
    });

    it('顔画像が未ロード・失敗なら後ろのアイテムも描かれないこと', async () => {
      const canvas = document.createElement('canvas');
      const renderer = new FaceRenderer(canvas);
      const ctx = canvas.getContext('2d') as unknown as { drawImage: ReturnType<typeof vi.fn> };
      await renderer.setImageConfig({ 'closed_open': 'broken_face.png', 'open_open': 'broken_face2.png' });
      await renderer.setOverlays(behind(items(['a.png']), 'a.png'), true);
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('全体 OFF なら後ろも手前も描かれないこと', async () => {
      const { renderer, ctx } = await setup();
      await renderer.setOverlays(behind(items(['a.png'], ['b.png']), 'a.png'), false);
      ctx.drawImage.mockClear();
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(srcs(ctx)).toEqual(['face_closed.png']);
    });

    it('後ろのアイテムのフォールバック描画にも followSway・wide の余白が効くこと', async () => {
      const { renderer, ctx } = await setup();
      vi.spyOn(performance, 'now').mockReturnValue(1000);
      renderer.setSway(5, 2000);
      renderer.setCanvasMargin('wide');
      const [a, b] = behind(items(['a.png'], ['b.png']), 'a.png', 'b.png');
      await renderer.setOverlays([a, { ...b, followSway: false }], true);
      ctx.drawImage.mockClear();
      renderer.updateState({ mouth: 'closed', eye: 'open' });
      expect(srcs(ctx)).toEqual(['a.png', 'b.png', 'face_closed.png']);
      // MockImage は natural サイズ不明なので faceRect 全面描画。offsetY = 240 * 5% = 12
      expect(ctx.drawImage.mock.calls[0].slice(1)).toEqual([160, 132, 320, 240]);
      expect(ctx.drawImage.mock.calls[1].slice(1)).toEqual([160, 120, 320, 240]);
    });
  });

  it('オーバーレイ未使用時は顔のみ 1 回描かれること（回帰）', async () => {
    const { renderer, ctx } = await setup();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  });

  it('performance.now は 1 フレームにつき 1 回だけ呼ばれること', async () => {
    const { renderer } = await setup();
    await renderer.setOverlays(items(['a.png'], ['b.png'], ['c.png']), true);
    const spy = vi.spyOn(performance, 'now');
    spy.mockClear();
    renderer.updateState({ mouth: 'closed', eye: 'open' });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
