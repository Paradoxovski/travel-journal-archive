const DEG2RAD = Math.PI / 180;
const MIN_PERSPECTIVE_SCALE = 0.6;
const MAX_PERSPECTIVE_SCALE = 1;
const PERSPECTIVE_SCALE_MID =
  (MIN_PERSPECTIVE_SCALE + MAX_PERSPECTIVE_SCALE) / 2;
const PERSPECTIVE_SCALE_RANGE =
  (MAX_PERSPECTIVE_SCALE - MIN_PERSPECTIVE_SCALE) / 2;

/**
 * 地球背面隐藏地平线迟滞阈值：
 * - 正面挂卡旋转到 dot <= -0.02 时进入背面完全隐藏（不可见、不可点击、不可聚焦）
 * - 已隐藏的背面挂卡需转回正面 dot >= 0.04 才恢复显示，避免地平线边缘反复闪烁
 * - 正面地平线过渡带 [0.04, 0.12] 执行平滑淡入淡出
 */
const FARSIDE_ENTER_DOT = -0.02;
const FARSIDE_EXIT_DOT = 0.04;
const FRONT_FULL_VISIBLE_DOT = 0.12;
/** 全球 WORLD 态提前半透明范围：卡片刚被地球弧面遮挡一点（dot < 0.34）即平滑柔化为半透明（不直接消失） */
const WORLD_EARLY_TRANSLUCENT_START_DOT = 0.34;
const WORLD_EARLY_TRANSLUCENT_FULL_DOT = 0.22;
const WORLD_EDGE_TRANSLUCENT_OPACITY = 0.26;

export type HemisphereVisibilityState = 'front' | 'horizon' | 'back';

export interface DepthTrackedMarkerItem {
  id?: string;
  root: HTMLElement;
  inner: HTMLElement;
  lnglat: [number, number];
  locationId: string | null;
}

export interface HemisphereDepthResult {
  visibilityState: HemisphereVisibilityState;
  opacity: string;
  filter: string;
  visibility: '' | 'hidden';
  isFarside: boolean;
  /** 背面挂卡完全不可交互、不可聚焦、不拦截地图拖动 */
  disablePointer: boolean;
  zIndex: string;
  /** 球面景深边长倍率：正对视点 1，进入远侧平滑降到 0.6；平面投影保持 1。 */
  scale: number;
}

/** 计算当前相机中心与目标经纬度在单位球面上的余弦点积（正值偏正面，负值偏背面）。 */
export function computeSphericalDot(
  centerLngLat: [number, number],
  markerLngLat: [number, number]
): number {
  const cLng = centerLngLat[0] * DEG2RAD;
  const cLat = centerLngLat[1] * DEG2RAD;
  const mLng = markerLngLat[0] * DEG2RAD;
  const mLat = markerLngLat[1] * DEG2RAD;
  return (
    Math.sin(cLat) * Math.sin(mLat) +
    Math.cos(cLat) * Math.cos(mLat) * Math.cos(mLng - cLng)
  );
}

function perspectiveScaleFromDot(dot: number): number {
  const clampedDot = Math.max(-1, Math.min(1, dot));
  const scale =
    PERSPECTIVE_SCALE_MID + PERSPECTIVE_SCALE_RANGE * clampedDot;
  return Number(scale.toFixed(3));
}

/** 供避让布局读取同一景深倍率，避免场景缩放与占位盒不一致。 */
export function computeHemisphereDepthScale(
  centerLngLat: [number, number],
  markerLngLat: [number, number],
  isGlobe: boolean
): number {
  if (!isGlobe) {
    return 1;
  }
  return perspectiveScaleFromDot(computeSphericalDot(centerLngLat, markerLngLat));
}

/** 独立评估地点在当前球面/平面下的正反面可见性状态（带地平线进出迟滞，供动态聚合与碰撞引擎共用） */
export function evaluateHemisphereVisibility(
  centerLngLat: [number, number],
  markerLngLat: [number, number],
  isGlobe: boolean,
  wasFarside = false
): {
  state: HemisphereVisibilityState;
  isFarside: boolean;
  dot: number;
  scale: number;
} {
  if (!isGlobe) {
    return { state: 'front', isFarside: false, dot: 1, scale: 1 };
  }
  const dot = computeSphericalDot(centerLngLat, markerLngLat);
  const scale = perspectiveScaleFromDot(dot);
  const isFarside = wasFarside
    ? dot < FARSIDE_EXIT_DOT
    : dot <= FARSIDE_ENTER_DOT;
  if (isFarside) {
    return { state: 'back', isFarside: true, dot, scale };
  }
  const state: HemisphereVisibilityState =
    dot >= FRONT_FULL_VISIBLE_DOT ? 'front' : 'horizon';
  return { state, isFarside: false, dot, scale };
}

/**
 * 计算单个 Marker 在 Globe / Mercator 下的球面深度与背面隐藏状态
 * - Mercator 平面模式不执行球体背面隐藏
 * - Globe 模式下，背面挂卡（含普通卡、聚合卡、圆点及选中地点卡）严格隐藏且禁用交互
 * - 正面地平线附近平滑淡入淡出，并带迟滞阈值避免边缘闪烁
 */
export function computeHemisphereDepthStyle(
  centerLngLat: [number, number],
  markerLngLat: [number, number],
  isGlobe: boolean,
  isSelected: boolean,
  wasFarside = false,
  earlyHorizonTranslucent = false
): HemisphereDepthResult {
  if (!isGlobe) {
    return {
      visibilityState: 'front',
      opacity: '1',
      filter: 'none',
      visibility: '',
      isFarside: false,
      disablePointer: false,
      zIndex: isSelected ? '40' : '20',
      scale: 1,
    };
  }

  const { state, isFarside, dot, scale } = evaluateHemisphereVisibility(
    centerLngLat,
    markerLngLat,
    isGlobe,
    wasFarside
  );

  if (isFarside) {
    return {
      visibilityState: 'back',
      opacity: '0',
      filter: 'none',
      visibility: 'hidden',
      isFarside: true,
      disablePointer: true,
      zIndex: '0',
      scale,
    };
  }

  // 全球 WORLD 态：在 dot 降到 [0.22, 0.34]（刚被地球边缘遮挡住一点）时提前平滑转为半透明，不直接消失
  if (earlyHorizonTranslucent) {
    if (dot >= WORLD_EARLY_TRANSLUCENT_START_DOT) {
      return {
        visibilityState: 'front',
        opacity: '1',
        filter: 'none',
        visibility: '',
        isFarside: false,
        disablePointer: false,
        zIndex: isSelected ? '40' : '20',
        scale,
      };
    }
    const span = Math.max(
      0.01,
      WORLD_EARLY_TRANSLUCENT_START_DOT - WORLD_EARLY_TRANSLUCENT_FULL_DOT
    );
    const rawT = Math.max(
      0,
      Math.min(1, (dot - WORLD_EARLY_TRANSLUCENT_FULL_DOT) / span)
    );
    const smooth = rawT * rawT * (3 - 2 * rawT);
    const opacity =
      WORLD_EDGE_TRANSLUCENT_OPACITY +
      smooth * (1 - WORLD_EDGE_TRANSLUCENT_OPACITY);
    const blurPx = (1 - smooth) * 1.25;
    const saturation = 0.72 + smooth * 0.28;
    return {
      visibilityState: 'horizon',
      opacity: opacity.toFixed(3),
      filter:
        blurPx > 0.05
          ? `blur(${blurPx.toFixed(2)}px) saturate(${saturation.toFixed(2)})`
          : 'none',
      visibility: '',
      isFarside: false,
      disablePointer: false,
      zIndex: isSelected ? '40' : '15',
      scale,
    };
  }

  if (state === 'front') {
    return {
      visibilityState: 'front',
      opacity: '1',
      filter: 'none',
      visibility: '',
      isFarside: false,
      disablePointer: false,
      zIndex: isSelected ? '40' : '20',
      scale,
    };
  }

  const fadeStart = wasFarside ? FARSIDE_EXIT_DOT : FARSIDE_ENTER_DOT;
  const fadeSpan = Math.max(0.01, FRONT_FULL_VISIBLE_DOT - fadeStart);
  const rawT = Math.max(0, Math.min(1, (dot - fadeStart) / fadeSpan));
  const smooth = rawT * rawT * (3 - 2 * rawT);
  const blurPx = (1 - smooth) * 1.4;
  const saturation = 0.72 + smooth * 0.28;

  return {
    visibilityState: 'horizon',
    opacity: smooth.toFixed(3),
    filter:
      blurPx > 0.05
        ? `blur(${blurPx.toFixed(2)}px) saturate(${saturation.toFixed(2)})`
        : 'none',
    visibility: '',
    isFarside: false,
    disablePointer: false,
    zIndex: isSelected ? '40' : '15',
    scale,
  };
}

/**
 * rAF 节流的球面背面深度更新控制器
 * 在 map move / 投影切换 / 选中变化时合并至单帧内批量更新，避免高频 DOM 抖动
 */
export class HemisphereDepthController {
  private rafId: number | null = null;
  private destroyed = false;
  private lastApplied = new WeakMap<
    HTMLElement,
    {
      visibilityState: HemisphereVisibilityState;
      opacity: string;
      filter: string;
      visibility: '' | 'hidden';
      pointerEvents: string;
      isFarside: boolean;
      zIndex: string;
      scale: number;
    }
  >();
  private readonly getContext: () => {
    items: readonly DepthTrackedMarkerItem[];
    center: [number, number] | null;
    isGlobe: boolean;
    selectedLocationId: string | null;
    /** 仅在 WORLD 态为 true：提前在地球边缘轻微遮挡时进入柔和半透明，不直接消失 */
    earlyHorizonTranslucent?: boolean;
  };
  private readonly onFarsideFlip?: () => void;

  constructor(
    getContext: () => {
      items: readonly DepthTrackedMarkerItem[];
      center: [number, number] | null;
      isGlobe: boolean;
      selectedLocationId: string | null;
      earlyHorizonTranslucent?: boolean;
    },
    options?: { onFarsideFlip?: () => void }
  ) {
    this.getContext = getContext;
    this.onFarsideFlip = options?.onFarsideFlip;
  }

  /** 请求在下一动画帧执行一次批量深度更新 */
  scheduleUpdate(): void {
    if (this.destroyed || this.rafId !== null) {
      return;
    }
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.updateNow();
    });
  }

  /** 立即同步刷新所有已挂载 Marker 的深度样式、背面隐藏状态与可聚焦性 */
  updateNow(): void {
    if (this.destroyed) {
      return;
    }

    const {
      items,
      center,
      isGlobe,
      selectedLocationId,
      earlyHorizonTranslucent = false,
    } = this.getContext();
    if (!center || items.length === 0) {
      return;
    }

    let flipped = false;

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const prev = this.lastApplied.get(item.inner);
      const isSelected = Boolean(
        item.locationId && item.locationId === selectedLocationId
      );
      const next = computeHemisphereDepthStyle(
        center,
        item.lnglat,
        isGlobe,
        isSelected,
        prev?.isFarside ?? false,
        earlyHorizonTranslucent
      );
      if (prev && prev.isFarside !== next.isFarside) {
        flipped = true;
      }
      const pointerEvents = next.disablePointer ? 'none' : '';
      if (
        prev &&
        prev.visibilityState === next.visibilityState &&
        prev.opacity === next.opacity &&
        prev.filter === next.filter &&
        prev.visibility === next.visibility &&
        prev.pointerEvents === pointerEvents &&
        prev.isFarside === next.isFarside &&
        prev.zIndex === next.zIndex &&
        prev.scale === next.scale
      ) {
        continue;
      }
      this.lastApplied.set(item.inner, {
        visibilityState: next.visibilityState,
        opacity: next.opacity,
        filter: next.filter,
        visibility: next.visibility,
        pointerEvents,
        isFarside: next.isFarside,
        zIndex: next.zIndex,
        scale: next.scale,
      });
      item.inner.dataset.hemisphereVisibility = next.visibilityState;
      item.inner.style.opacity = next.opacity;
      item.inner.style.filter = next.filter;
      item.inner.style.visibility = next.visibility;
      item.root.style.visibility = next.visibility;
      item.inner.style.pointerEvents = pointerEvents;
      item.root.style.pointerEvents = pointerEvents;
      item.inner.classList.toggle('tja-is-farside', next.isFarside);
      item.root.style.zIndex = next.zIndex;
      item.inner.style.setProperty('--tja-depth-scale', String(next.scale));

      if (next.isFarside) {
        item.inner.tabIndex = -1;
        item.inner.setAttribute('aria-hidden', 'true');
        if (document.activeElement === item.inner) {
          item.inner.blur();
        }
      } else {
        item.inner.tabIndex = 0;
        item.inner.removeAttribute('aria-hidden');
      }
    }

    if (flipped) {
      this.onFarsideFlip?.();
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
