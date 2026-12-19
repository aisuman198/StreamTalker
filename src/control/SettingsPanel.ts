/**
 * SettingsPanel
 *
 * 感度・瞬き・揺れ設定コンポーネント。
 * 感度・口パク・瞬き・上下揺れのスライダーに加えて、トグル（チェックボックス）も提供する。
 */

import type { AppConfig, CanvasMargin } from '../shared/types';
import { DEFAULT_CONFIG } from '../shared/constants';

export type SettingsValue = Pick<
  AppConfig,
  'threshold' | 'smoothingTimeConstant' | 'lipSyncCycleMs' | 'blinkIntervalBase' | 'swayAmplitudePercent' | 'swayPeriodMs'
>;

export interface SettingsPanelOptions {
  /** 値変更時のコールバック */
  onChange: (values: SettingsValue) => void;
  /** 初期値 */
  initialValues?: Partial<SettingsValue>;
  /** 背景色の初期値 */
  initialBackgroundColor?: string;
  /** 背景色変更時のコールバック */
  onBackgroundColorChange?: (color: string) => void;
  /** 背景透明の初期値 */
  initialTransparentBackground?: boolean;
  /** 背景透明トグル変更時のコールバック */
  onTransparentBackgroundChange?: (transparent: boolean) => void;
  /** 表示枠の余白の初期値 */
  initialCanvasMargin?: CanvasMargin;
  /** 表示枠の余白トグル変更時のコールバック */
  onCanvasMarginChange?: (margin: CanvasMargin) => void;
}

interface SliderConfig {
  key: keyof SettingsValue;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  /** 表示用フォーマッター */
  format: (v: number) => string;
}

const SLIDER_CONFIGS: SliderConfig[] = [
  {
    key: 'threshold',
    label: '音量閾値（Threshold）',
    min: 0.01,
    max: 0.5,
    step: 0.01,
    defaultValue: DEFAULT_CONFIG.threshold,
    format: (v) => v.toFixed(2),
  },
  {
    key: 'smoothingTimeConstant',
    label: '平滑化係数（Smoothing）',
    min: 0,
    max: 1,
    step: 0.05,
    defaultValue: DEFAULT_CONFIG.smoothingTimeConstant,
    format: (v) => v.toFixed(2),
  },
  {
    key: 'lipSyncCycleMs',
    label: '口パク速度（LipSync Cycle）',
    min: 25,
    max: 500,
    step: 1,
    defaultValue: DEFAULT_CONFIG.lipSyncCycleMs,
    format: (v) => `${v} ms`,
  },
  {
    key: 'blinkIntervalBase',
    label: '瞬き間隔（基準値）',
    min: 1000,
    max: 10000,
    step: 500,
    defaultValue: DEFAULT_CONFIG.blinkIntervalBase,
    format: (v) => `${v} ms`,
  },
  {
    key: 'swayAmplitudePercent',
    label: '上下揺れの振れ幅（画像の高さに対する割合）',
    min: 0,
    max: 10,
    step: 0.1,
    defaultValue: DEFAULT_CONFIG.swayAmplitudePercent,
    format: (v) => `${v.toFixed(1)} %`,
  },
  {
    key: 'swayPeriodMs',
    label: '上下揺れの周期（小さいほど速い）',
    min: 500,
    max: 10000,
    step: 100,
    defaultValue: DEFAULT_CONFIG.swayPeriodMs,
    format: (v) => `${v} ms`,
  },
];

export class SettingsPanel {
  private container: HTMLDivElement;
  private onChange: (values: SettingsValue) => void;
  private onBackgroundColorChange?: (color: string) => void;
  private values: SettingsValue;
  private colorInput: HTMLInputElement | null = null;
  private transparentInput: HTMLInputElement | null = null;
  private onTransparentBackgroundChange?: (transparent: boolean) => void;
  private marginInput: HTMLInputElement | null = null;
  private onCanvasMarginChange?: (margin: CanvasMargin) => void;
  /** key → { slider, valueDisplay } */
  private sliders: Map<
    keyof SettingsValue,
    { slider: HTMLInputElement; valueDisplay: HTMLSpanElement }
  > = new Map();

  constructor(options: SettingsPanelOptions) {
    this.onChange = options.onChange;
    this.onBackgroundColorChange = options.onBackgroundColorChange;
    this.onTransparentBackgroundChange = options.onTransparentBackgroundChange;
    this.onCanvasMarginChange = options.onCanvasMarginChange;

    // 初期値（デフォルト値をベースに上書き）
    this.values = {
      threshold: options.initialValues?.threshold ?? DEFAULT_CONFIG.threshold,
      smoothingTimeConstant: options.initialValues?.smoothingTimeConstant ?? DEFAULT_CONFIG.smoothingTimeConstant,
      lipSyncCycleMs: options.initialValues?.lipSyncCycleMs ?? DEFAULT_CONFIG.lipSyncCycleMs,
      blinkIntervalBase: options.initialValues?.blinkIntervalBase ?? DEFAULT_CONFIG.blinkIntervalBase,
      swayAmplitudePercent: options.initialValues?.swayAmplitudePercent ?? DEFAULT_CONFIG.swayAmplitudePercent,
      swayPeriodMs: options.initialValues?.swayPeriodMs ?? DEFAULT_CONFIG.swayPeriodMs,
    };

    this.container = document.createElement('div');
    this.container.className = 'settings-panel';

    const title = document.createElement('h3');
    title.textContent = '感度・瞬き・揺れ設定';
    title.className = 'section-title';
    this.container.appendChild(title);

    this.buildTransparentToggle(options.initialTransparentBackground ?? DEFAULT_CONFIG.transparentBackground);
    this.buildColorPicker(options.initialBackgroundColor ?? DEFAULT_CONFIG.backgroundColor);
    this.updateColorPickerState();
    this.buildCanvasMarginToggle(options.initialCanvasMargin ?? DEFAULT_CONFIG.canvasMargin);

    for (const config of SLIDER_CONFIGS) {
      this.buildSlider(config);
    }
  }

  getElement(): HTMLDivElement {
    return this.container;
  }

  /** 現在の設定値を取得 */
  getValues(): SettingsValue {
    return { ...this.values };
  }

  /** 外部から値をセット */
  setValues(values: Partial<SettingsValue> & { backgroundColor?: string; transparentBackground?: boolean; canvasMargin?: CanvasMargin }): void {
    for (const config of SLIDER_CONFIGS) {
      const key = config.key;
      const newVal = values[key];
      if (newVal !== undefined) {
        this.values[key] = newVal;
        const entry = this.sliders.get(key);
        if (entry) {
          entry.slider.value = String(newVal);
          entry.valueDisplay.textContent = config.format(newVal);
        }
      }
    }
    if (values.backgroundColor !== undefined && this.colorInput) {
      this.colorInput.value = values.backgroundColor;
    }
    if (values.transparentBackground !== undefined && this.transparentInput) {
      this.transparentInput.checked = values.transparentBackground;
      this.updateColorPickerState();
    }
    if (values.canvasMargin !== undefined && this.marginInput) {
      this.marginInput.checked = values.canvasMargin === 'wide';
    }
  }

  // ---------- private ----------

  private buildCanvasMarginToggle(initial: CanvasMargin): void {
    const wrapper = document.createElement('div');
    wrapper.className = 'slider-group';

    const label = document.createElement('label');
    label.htmlFor = 'toggle-canvas-margin';
    label.className = 'form-label';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'toggle-canvas-margin';
    input.checked = initial === 'wide';
    input.addEventListener('change', () => {
      this.onCanvasMarginChange?.(input.checked ? 'wide' : 'none');
    });
    this.marginInput = input;

    label.appendChild(input);
    label.appendChild(document.createTextNode(' アイテム用の余白を広げる'));
    wrapper.appendChild(label);

    const note = document.createElement('p');
    note.className = 'overlay-description';
    note.textContent =
      'キャラの周囲に上下左右 1/2 個分の余白を取ります。ON にしたら OBS のブラウザソースの幅・高さを 2 倍にし、位置を合わせ直してください（最初の 1 回だけ）';
    wrapper.appendChild(note);
    this.container.appendChild(wrapper);
  }

  private buildTransparentToggle(initial: boolean): void {
    const wrapper = document.createElement('div');
    wrapper.className = 'slider-group';

    const label = document.createElement('label');
    label.htmlFor = 'toggle-transparent-background';
    label.className = 'form-label';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'toggle-transparent-background';
    input.checked = initial;

    input.addEventListener('change', () => {
      this.updateColorPickerState();
      this.onTransparentBackgroundChange?.(input.checked);
    });

    this.transparentInput = input;

    label.appendChild(input);
    label.appendChild(document.createTextNode(' 背景を透明にする（OBS推奨・クロマキー不要）'));
    wrapper.appendChild(label);
    this.container.appendChild(wrapper);
  }

  /** 透明ON時は背景色ピッカーを無効化してグレーアウトする */
  private updateColorPickerState(): void {
    if (!this.colorInput || !this.transparentInput) return;
    const transparent = this.transparentInput.checked;
    this.colorInput.disabled = transparent;
    this.colorInput.style.opacity = transparent ? '0.4' : '';
  }

  private buildColorPicker(initialColor: string): void {
    const wrapper = document.createElement('div');
    wrapper.className = 'slider-group';

    const labelRow = document.createElement('div');
    labelRow.className = 'slider-label-row';

    const label = document.createElement('label');
    label.htmlFor = 'color-background';
    label.textContent = '背景色（OBS クロマキー用）';
    label.className = 'form-label';
    labelRow.appendChild(label);

    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.id = 'color-background';
    colorInput.value = initialColor;
    colorInput.className = 'color-picker';

    colorInput.addEventListener('input', () => {
      this.onBackgroundColorChange?.(colorInput.value);
    });

    this.colorInput = colorInput;

    wrapper.appendChild(labelRow);
    wrapper.appendChild(colorInput);
    this.container.appendChild(wrapper);
  }

  private buildSlider(config: SliderConfig): void {
    const wrapper = document.createElement('div');
    wrapper.className = 'slider-group';

    // ラベル行（ラベル + 現在値表示）
    const labelRow = document.createElement('div');
    labelRow.className = 'slider-label-row';

    const label = document.createElement('label');
    label.htmlFor = `slider-${config.key}`;
    label.textContent = config.label;
    label.className = 'form-label';

    const valueDisplay = document.createElement('span');
    valueDisplay.className = 'slider-value';
    valueDisplay.textContent = config.format(this.values[config.key]);

    labelRow.appendChild(label);
    labelRow.appendChild(valueDisplay);

    // スライダー
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = `slider-${config.key}`;
    slider.className = 'range-slider';
    slider.min = String(config.min);
    slider.max = String(config.max);
    slider.step = String(config.step);
    slider.value = String(this.values[config.key]);

    this.sliders.set(config.key, { slider, valueDisplay });

    slider.addEventListener('input', () => {
      const newVal = parseFloat(slider.value);
      this.values[config.key] = newVal;
      valueDisplay.textContent = config.format(newVal);
      this.onChange(this.getValues());
    });

    // 最小・最大ラベル行
    const rangeLabels = document.createElement('div');
    rangeLabels.className = 'range-labels';
    const minLabel = document.createElement('span');
    minLabel.textContent = config.format(config.min);
    const maxLabel = document.createElement('span');
    maxLabel.textContent = config.format(config.max);
    rangeLabels.appendChild(minLabel);
    rangeLabels.appendChild(maxLabel);

    wrapper.appendChild(labelRow);
    wrapper.appendChild(slider);
    wrapper.appendChild(rangeLabels);

    this.container.appendChild(wrapper);
  }
}
