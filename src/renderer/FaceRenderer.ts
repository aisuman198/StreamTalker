import type { CanvasMargin, FaceState, ImageConfig, ImageStateKey, MouthState, EyeState, OverlayItem } from '../shared/types.js';
import {
  CANVAS_MARGIN_WIDE_RATIO,
  DEFAULT_CONFIG,
  OVERLAY_BEHIND_CHARACTER_DEFAULT,
  OVERLAY_FOLLOW_SWAY_DEFAULT,
  PREVIEW_SERVER_PORT,
} from '../shared/constants';
import { isLocalAbsolutePath } from '../shared/pathUtils';

/**
 * 時刻 t (ms) における上下揺れのオフセット (px, 下方向が正) を返す。
 * (1 - cos) / 2 のサイン型イージングで、上端・下端で減速し中間で最速になる。
 * 下方向のみに動かすことで、画像下端（身体の切れ目）に隙間を作らない。
 */
export function swayOffset(t: number, amplitude: number, period: number): number {
  if (period <= 0) return 0;
  const phase = (t % period) / period;
  return amplitude * (1 - Math.cos(2 * Math.PI * phase)) / 2;
}

export interface DebugInfo {
  volume: number;
  threshold: number;
  audioContextState: string;
  mouthState: string;
  eyeState: string;
  speaking: boolean;
}

/** キャラを描く矩形（キャンバス座標、px） */
export interface FaceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class FaceRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private imageCache = new Map<string, HTMLImageElement>();
  private currentState: FaceState | null = null;
  private imageConfig: ImageConfig | null = null;
  /** 装飾アイテムの配置基準（closed_open）の解決済み URL。setImageConfig で 1 回だけ計算する */
  private refImageUrl: string | null = null;
  private animFrameId: number | null = null;
  private backgroundColor: string = DEFAULT_CONFIG.backgroundColor;
  private transparentBackground: boolean = DEFAULT_CONFIG.transparentBackground;
  private debugInfo: DebugInfo | null = null;
  private swayAmplitudePercent: number = DEFAULT_CONFIG.swayAmplitudePercent;
  private swayPeriodMs: number = DEFAULT_CONFIG.swayPeriodMs;
  private overlays: { resolvedSrc: string; enabled: boolean; x: number; y: number; scale: number; rotation: number; followSway: boolean; behindCharacter: boolean }[] = [];
  private canvasMargin: CanvasMargin = DEFAULT_CONFIG.canvasMargin;
  private overlaysEnabled: boolean = DEFAULT_CONFIG.overlaysEnabled;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get 2D context');
    this.ctx = ctx;
  }

  // 画像設定を更新（設定変更時に呼ぶ）
  async setImageConfig(config: ImageConfig): Promise<void> {
    this.imageConfig = config;
    this.refImageUrl = config.closed_open ? this.toSrc(config.closed_open) : null;
    // 設定された画像をプリロード（一部失敗しても他の画像は継続してロード）
    const urls = Object.values(config).filter(Boolean) as string[];
    await Promise.allSettled(urls.map(url => this.loadImage(url)));
  }

  // 装飾アイテムを設定（enabled に関係なく全件プリロード。失敗しても reject しない）
  async setOverlays(items: readonly OverlayItem[], enabled: boolean): Promise<void> {
    this.overlays = items
      .filter(item => item.src)
      .map(item => ({
        resolvedSrc: this.toSrc(item.src),
        enabled: item.enabled,
        x: item.x,
        y: item.y,
        scale: item.scale,
        rotation: item.rotation ?? 0,
        followSway: item.followSway ?? OVERLAY_FOLLOW_SWAY_DEFAULT,
        behindCharacter: item.behindCharacter ?? OVERLAY_BEHIND_CHARACTER_DEFAULT,
      }));
    this.overlaysEnabled = enabled;
    await Promise.allSettled(this.overlays.map(o => this.loadImage(o.resolvedSrc)));
    this.draw();
  }

  // FaceStateを更新（変化があった時のみ再描画）
  updateState(state: FaceState): void {
    const changed =
      !this.currentState ||
      this.currentState.mouth !== state.mouth ||
      this.currentState.eye !== state.eye;

    if (changed) {
      this.currentState = { ...state };
      this.draw();
    }
  }

  // アニメーションループ開始（外部から呼ぶ）
  startLoop(): void {
    const loop = () => {
      this.draw();
      this.animFrameId = requestAnimationFrame(loop);
    };
    this.animFrameId = requestAnimationFrame(loop);
  }

  stopLoop(): void {
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  // エラーメッセージをCanvasに表示（OBS上でも確認できるように）
  showError(message: string): void {
    this.clearCanvas();
    this.ctx.fillStyle = '#FF0000';
    this.ctx.font = '14px sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';
    this.ctx.fillText(message, this.canvas.width / 2, this.canvas.height / 2);
  }

  // デバッグ情報を更新して再描画（?debug=1 モード用）
  setDebugInfo(info: DebugInfo): void {
    this.debugInfo = info;
    this.draw();
  }

  // 背景色を設定して即座に再描画
  setBackgroundColor(color: string): void {
    this.backgroundColor = color;
    this.draw();
  }

  // 背景透明モードを設定して即座に再描画
  setTransparentBackground(v: boolean): void {
    this.transparentBackground = v;
    this.draw();
  }

  // 表示枠の余白を設定して即座に再描画
  setCanvasMargin(margin: CanvasMargin): void {
    this.canvasMargin = margin;
    this.draw();
  }

  // 上下揺れの振れ幅（キャラ画像の高さに対する %）と 1 往復の時間 (ms) を設定
  setSway(amplitudePercent: number, periodMs: number): void {
    this.swayAmplitudePercent = amplitudePercent;
    this.swayPeriodMs = periodMs;
  }

  private clearCanvas(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.transparentBackground) return;
    this.ctx.fillStyle = this.backgroundColor;
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * キャラを描く矩形。'none' はキャンバス全体、'wide' は各辺にキャラ幅・高さの
   * CANVAS_MARGIN_WIDE_RATIO ぶんの余白を取り、キャンバス中央に縮めて置く
   */
  private faceRect(): FaceRect {
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (this.canvasMargin !== 'wide') return { x: 0, y: 0, w: W, h: H };
    const k = 1 / (1 + 2 * CANVAS_MARGIN_WIDE_RATIO);
    const w = W * k;
    const h = H * k;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }

  // 現在時刻における上下揺れのオフセット (px)。振れ幅はキャラ画像（faceRect）の高さに対する割合で指定し、OBS とプレビューで見た目を揃える
  private currentSwayOffset(rect: FaceRect): number {
    const amplitudePx = rect.h * this.swayAmplitudePercent / 100;
    return swayOffset(performance.now(), amplitudePx, this.swayPeriodMs);
  }

  // キャラの後ろ (behind = true) か手前 (false) の装飾アイテムを配列順（後ろほど手前）に描画。followSway のアイテムは顔と同じ offsetY で揺れ、それ以外は固定
  // 配置はキャラ画像（基準画像）のピクセル空間に対する x / y (%) と scale (%) で決める
  private drawOverlays(behind: boolean, offsetY: number, faceImg: HTMLImageElement, rect: FaceRect): void {
    if (!this.overlaysEnabled) return;
    const refCached = this.refImageUrl ? this.imageCache.get(this.refImageUrl) : undefined;
    const ref = refCached?.complete ? refCached : faceImg;
    const refW = ref.naturalWidth;
    const refH = ref.naturalHeight;
    const refValid = refW > 0 && refH > 0;
    for (const overlay of this.overlays) {
      if (!overlay.enabled || overlay.behindCharacter !== behind) continue;
      const img = this.imageCache.get(overlay.resolvedSrc);
      if (!img?.complete) continue;
      const itemOffsetY = overlay.followSway ? offsetY : 0;
      if (refValid && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const k = overlay.scale / 100;
        const w = img.naturalWidth * k * (rect.w / refW);
        const h = img.naturalHeight * k * (rect.h / refH);
        const cx = rect.x + (overlay.x / 100) * rect.w;
        const cy = rect.y + (overlay.y / 100) * rect.h + itemOffsetY;
        if (overlay.rotation !== 0) {
          this.ctx.save();
          try {
            this.ctx.translate(cx, cy);
            this.ctx.rotate((overlay.rotation * Math.PI) / 180);
            this.ctx.drawImage(img, -w / 2, -h / 2, w, h);
          } finally {
            this.ctx.restore();
          }
        } else {
          this.ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
        }
      } else {
        this.ctx.drawImage(img, rect.x, rect.y + itemOffsetY, rect.w, rect.h);
      }
    }
  }

  private draw(): void {
    if (!this.currentState || !this.imageConfig) {
      // 設定未完了でもデバッグオーバーレイは表示する
      if (this.debugInfo) {
        this.clearCanvas();
        this.renderDebugOverlay(this.debugInfo);
      }
      return;
    }

    this.clearCanvas();

    // フォールバックロジックで画像URLを解決
    const url = this.resolveImageUrl(this.currentState.mouth, this.currentState.eye);
    if (url) {
      const img = this.imageCache.get(url);
      if (img?.complete) {
        const rect = this.faceRect();
        const offsetY = this.currentSwayOffset(rect);
        this.drawOverlays(true, offsetY, img, rect);
        this.ctx.drawImage(img, rect.x, rect.y + offsetY, rect.w, rect.h);
        this.drawOverlays(false, offsetY, img, rect);
      }
    }

    if (this.debugInfo) {
      this.renderDebugOverlay(this.debugInfo);
    }
  }

  private renderDebugOverlay(info: DebugInfo): void {
    const W = this.canvas.width;
    const BAR_Y = 46;
    const BAR_H = 12;
    const BAR_X = 8;
    const BAR_W = W - 16;

    // 半透明背景
    this.ctx.fillStyle = 'rgba(0,0,0,0.65)';
    this.ctx.fillRect(0, 0, W, 70);

    // 音量バー（最大 = threshold × 2 でフルスケール）
    const maxVol = info.threshold * 2;
    const barFill = Math.min(1, info.volume / maxVol) * BAR_W;
    this.ctx.fillStyle = info.speaking ? '#00CC44' : '#FFAA00';
    this.ctx.fillRect(BAR_X, BAR_Y, barFill, BAR_H);

    // 閾値ライン
    const thresholdX = BAR_X + (info.threshold / maxVol) * BAR_W;
    this.ctx.fillStyle = '#FF4444';
    this.ctx.fillRect(thresholdX, BAR_Y - 2, 2, BAR_H + 4);

    // テキスト
    this.ctx.fillStyle = '#FFFFFF';
    this.ctx.font = '11px monospace';
    this.ctx.textAlign = 'left';
    this.ctx.textBaseline = 'top';
    this.ctx.fillText(
      `vol:${info.volume.toFixed(3)} thr:${info.threshold.toFixed(3)} ctx:${info.audioContextState}`,
      BAR_X, 8,
    );
    this.ctx.fillText(
      `mouth:${info.mouthState}  eye:${info.eyeState}  speaking:${info.speaking}`,
      BAR_X, 22,
    );
  }

  private resolveImageUrl(mouth: MouthState, eye: EyeState): string | null {
    if (!this.imageConfig) return null;
    const config: Partial<Record<ImageStateKey, string>> = this.imageConfig;

    const raw =
      config[`${mouth}_${eye}` as const] ||
      config[`${mouth}_open` as const] ||
      config[`closed_${eye}` as const] ||
      config.closed_open ||
      null;
    return raw ? this.toSrc(raw) : null;
  }

  /**
   * 絶対ファイルパス（POSIX / Windows ドライブレター / UNC）をプレビューサーバーの画像 API URL に変換する。
   * HTTP/data URL はそのまま返す。
   * file:// を直接使うと Electron の HTTP コンテキスト（開発時）でブロックされるため、
   * 常に http://localhost:{PREVIEW_SERVER_PORT}/api/image 経由でロードする。
   */
  private toSrc(path: string): string {
    if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:')) return path;
    if (isLocalAbsolutePath(path)) {
      // UTF-8 バイト列を base64 に変換（Node.js の Buffer.from(path).toString('base64') と等価）
      const bytes = new TextEncoder().encode(path);
      let binStr = '';
      for (let i = 0; i < bytes.length; i++) {
        binStr += String.fromCharCode(bytes[i]);
      }
      const encoded = encodeURIComponent(btoa(binStr));
      return `http://localhost:${PREVIEW_SERVER_PORT}/api/image?src=${encoded}`;
    }
    return path;
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    const src = this.toSrc(url);
    if (this.imageCache.has(src)) {
      return Promise.resolve(this.imageCache.get(src)!);
    }
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        this.imageCache.set(src, img);
        resolve(img);
      };
      img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
      img.src = src;
    });
  }
}
