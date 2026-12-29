import { describe, it, expect, vi, afterEach } from 'vitest';
import { applyRendererConfig } from './index';
import type { FaceRenderer } from './FaceRenderer';
import type { AppConfig } from '../shared/types';
import { DEFAULT_CONFIG } from '../shared/constants';

const makeMockRenderer = () => ({
  setImageConfig: vi.fn().mockResolvedValue(undefined),
  setTransparentBackground: vi.fn(),
  setBackgroundColor: vi.fn(),
  setSway: vi.fn(),
  setCanvasMargin: vi.fn(),
  setOverlays: vi.fn().mockResolvedValue(undefined),
});

const asRenderer = (m: ReturnType<typeof makeMockRenderer>): FaceRenderer =>
  m as unknown as FaceRenderer;

describe('applyRendererConfig', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('正規化済みの overlays と overlaysEnabled で setOverlays を呼ぶこと', async () => {
    const renderer = makeMockRenderer();
    const config = {
      ...DEFAULT_CONFIG,
      images: { closed_open: 'a.png', open_open: 'b.png' },
      overlaysEnabled: false,
      overlays: [
        { id: 'x', src: 'o1.png', enabled: false, extra: 1 },
        { id: 'x', src: 'o2.png' },
        { id: 'bad', src: '' },
        null,
      ],
    } as unknown as AppConfig;

    await applyRendererConfig(asRenderer(renderer), config);

    expect(renderer.setOverlays).toHaveBeenCalledTimes(1);
    expect(renderer.setOverlays).toHaveBeenCalledWith(
      [
        { id: 'x', src: 'o1.png', enabled: false, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
        { id: 'overlay-1', src: 'o2.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false },
      ],
      false,
    );
  });

  it('canvasMargin を正規化して setCanvasMargin に渡すこと（不正・欠落は none）', async () => {
    const renderer = makeMockRenderer();
    const base = { images: { closed_open: 'a.png', open_open: 'b.png' } };
    await applyRendererConfig(asRenderer(renderer), { ...base, canvasMargin: 'wide' } as unknown as AppConfig);
    expect(renderer.setCanvasMargin).toHaveBeenLastCalledWith('wide');
    await applyRendererConfig(asRenderer(renderer), { ...base, canvasMargin: 'x' } as unknown as AppConfig);
    expect(renderer.setCanvasMargin).toHaveBeenLastCalledWith('none');
    await applyRendererConfig(asRenderer(renderer), base as unknown as AppConfig);
    expect(renderer.setCanvasMargin).toHaveBeenLastCalledWith('none');
  });

  it('overlays / overlaysEnabled が欠落していれば [] と true で呼ぶこと', async () => {
    const renderer = makeMockRenderer();
    const config = { images: { closed_open: 'a.png', open_open: 'b.png' } } as unknown as AppConfig;

    await applyRendererConfig(asRenderer(renderer), config);

    expect(renderer.setOverlays).toHaveBeenCalledWith([], true);
  });

  it('画像ロード中に後続の呼び出しが完了した場合、古い呼び出しは overlays を上書きしないこと', async () => {
    const renderer = makeMockRenderer();
    let resolveFirst!: () => void;
    renderer.setImageConfig
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValue(undefined);
    const images = { closed_open: 'a.png', open_open: 'b.png' };
    const first = {
      ...DEFAULT_CONFIG,
      images,
      canvasMargin: 'none',
      overlaysEnabled: true,
      overlays: [{ id: 'old', src: 'old.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }],
    } as unknown as AppConfig;
    const second = {
      ...DEFAULT_CONFIG,
      images,
      canvasMargin: 'wide',
      overlaysEnabled: false,
      overlays: [{ id: 'new', src: 'new.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }],
    } as unknown as AppConfig;

    const p1 = applyRendererConfig(asRenderer(renderer), first);
    await applyRendererConfig(asRenderer(renderer), second);
    resolveFirst();
    await p1;

    expect(renderer.setOverlays).toHaveBeenCalledTimes(1);
    expect(renderer.setOverlays.mock.calls.at(-1)).toEqual([
      [{ id: 'new', src: 'new.png', enabled: true, x: 50, y: 50, scale: 100, rotation: 0, followSway: true, behindCharacter: false }],
      false,
    ]);
    expect(renderer.setCanvasMargin).toHaveBeenCalledTimes(1);
    expect(renderer.setCanvasMargin).toHaveBeenCalledWith('wide');
    expect(renderer.setBackgroundColor).toHaveBeenCalledTimes(1);
  });
});
