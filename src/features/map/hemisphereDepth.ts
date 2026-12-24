const DEG2RAD = Math.PI / 180;
const MIN_PERSPECTIVE_SCALE = 0.6;
const MAX_PERSPECTIVE_SCALE = 1;
const PERSPECTIVE_SCALE_MID =
  (MIN_PERSPECTIVE_SCALE + MAX_PERSPECTIVE_SCALE) / 2;
const PERSPECTIVE_SCALE_RANGE =
  (MAX_PERSPECTIVE_SCALE - MIN_PERSPECTIVE_SCALE) / 2;

export interface DepthTrackedMarkerItem {
  root: HTMLElement;
  inner: HTMLElement;
  lnglat: [number, number];
  locationId: string | null;
}

export interface HemisphereDepthResult {
  opacity: string;
  filter: string;
  isFarside: boolean;
  /** 背面挂卡不可交互。 */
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

function sphericalDot(
  centerLngLat: [number, number],
  markerLngLat: [number, number]
): number {
  return computeSphericalDot(centerLngLat, markerLngLat);
}

function perspectiveScaleFromDot(dot: number): number {
  const clampedDot = Math.max(-1, Math.min(1, dot));
  const scale =
    PERSPECTIVE_SCALE_MID + PERSPECTIVE_SCALE_RANGE * clampedDot;
  return Number(scale.toFixed(3));
}

/** 供避让布局读取同一景深倍率，避免场景缩放与碰撞占位不一致。 */
export function computeHemisphereDepthScale(
  centerLngLat: [number, number],
  markerLngLat: [number, number],
  isGlobe: boolean
): number {
  if (!isGlobe) {
    return 1;
  }
  return perspectiveScaleFromDot(sphericalDot(centerLngLat, markerLngLat));
}

/**
 * 计算单个 Marker 在 Globe / Mercator 下的球面深度视觉样式
 * 在正面地平线附近平滑淡入，背面完全隐藏。
 */
export function computeHemisphereDepthStyle(
  centerLngLat: [number, number],
  markerLngLat: [number, number],
  isGlobe: boolean,
  isSelected: boolean
): HemisphereDepthResult {
  if (!isGlobe) {
    return {
      opacity: '1',
      filter: 'none',
      isFarside: false,
      disablePointer: false,
      zIndex: isSelected ? '40' : '20',
      scale: 1,
    };
  }

  const dot = sphericalDot(centerLngLat, markerLngLat);
  const scale = perspectiveScaleFromDot(dot);

  if (dot <= 0) {
    return {
      opacity: '0',
      filter: 'none',
      isFarside: true,
      disablePointer: true,
      zIndex: '0',
      scale,
    };
  }

  if (dot >= 0.16) {
    return {
      opacity: '1',
      filter: 'none',
      isFarside: false,
      disablePointer: false,
      zIndex: isSelected ? '40' : '20',
      scale,
    };
  }

  const rawT = Math.max(0, Math.min(1, dot / 0.16));
  const smooth = rawT * rawT * (3 - 2 * rawT);
  const opacity = smooth;
  const blurPx = (1 - smooth) * 1.6;
  const saturation = 0.65 + smooth * 0.35;
  const isFarside = false;
  const disablePointer = false;

  return {
    opacity: opacity.toFixed(3),
    filter:
      blurPx > 0.05
        ? `blur(${blurPx.toFixed(2)}px) saturate(${saturation.toFixed(2)})`
        : 'none',
    isFarside,
    disablePointer,
    zIndex: isFarside ? (isSelected ? '32' : '5') : isSelected ? '40' : '15',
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
      opacity: string;
      filter: string;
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
  };

  constructor(
    getContext: () => {
      items: readonly DepthTrackedMarkerItem[];
      center: [number, number] | null;
      isGlobe: boolean;
      selectedLocationId: string | null;
    }
  ) {
    this.getContext = getContext;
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

  /** 立即同步刷新所有已挂载 Marker 的深度样式与层级 */
  updateNow(): void {
    if (this.destroyed) {
      return;
    }

    const { items, center, isGlobe, selectedLocationId } = this.getContext();
    if (!center || items.length === 0) {
      return;
    }

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const isSelected = Boolean(
        item.locationId && item.locationId === selectedLocationId
      );
      const next = computeHemisphereDepthStyle(
        center,
        item.lnglat,
        isGlobe,
        isSelected
      );
      const pointerEvents = next.disablePointer ? 'none' : '';
      const prev = this.lastApplied.get(item.inner);
      if (
        prev &&
        prev.opacity === next.opacity &&
        prev.filter === next.filter &&
        prev.pointerEvents === pointerEvents &&
        prev.isFarside === next.isFarside &&
        prev.zIndex === next.zIndex &&
        prev.scale === next.scale
      ) {
        continue;
      }
      this.lastApplied.set(item.inner, {
        opacity: next.opacity,
        filter: next.filter,
        pointerEvents,
        isFarside: next.isFarside,
        zIndex: next.zIndex,
        scale: next.scale,
      });
      item.inner.style.opacity = next.opacity;
      item.inner.style.filter = next.filter;
      item.inner.style.pointerEvents = pointerEvents;
      item.root.style.pointerEvents = pointerEvents;
      item.inner.classList.toggle('tja-is-farside', next.isFarside);
      item.root.style.zIndex = next.zIndex;
      item.inner.style.setProperty('--tja-depth-scale', String(next.scale));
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
