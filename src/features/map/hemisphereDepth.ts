const DEG2RAD = Math.PI / 180;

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
  /** 保留字段以兼容调用方；当前所有可见的半透明背侧挂卡都允许点击飞往对应地点 */
  disablePointer: boolean;
  zIndex: string;
}

/**
 * 计算单个 Marker 在 Globe / Mercator 下的球面深度视觉样式
 * 使用球面余弦点积在 [-0.14, 0.16] 区间执行 smoothstep 平滑过渡，消除地平线边缘闪烁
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
    };
  }

  const cLng = centerLngLat[0] * DEG2RAD;
  const cLat = centerLngLat[1] * DEG2RAD;
  const mLng = markerLngLat[0] * DEG2RAD;
  const mLat = markerLngLat[1] * DEG2RAD;

  const dot =
    Math.sin(cLat) * Math.sin(mLat) +
    Math.cos(cLat) * Math.cos(mLat) * Math.cos(mLng - cLng);

  if (dot >= 0.16) {
    return {
      opacity: '1',
      filter: 'none',
      isFarside: false,
      disablePointer: false,
      zIndex: isSelected ? '40' : '20',
    };
  }

  const rawT = Math.max(0, Math.min(1, (dot + 0.14) / 0.3));
  const smooth = rawT * rawT * (3 - 2 * rawT);
  const opacity = 0.24 + smooth * 0.76;
  const blurPx = (1 - smooth) * 1.6;
  const saturation = 0.65 + smooth * 0.35;
  const isFarside = dot < 0.02;
  // 地球另一端以半透明展示的挂卡同样承担快速导航：始终允许点击并由相机飞往对应区域。
  // 仅通过透明度与景深表达“尚未转到正面”，不再用 pointer-events 阻断交互。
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
        prev.zIndex === next.zIndex
      ) {
        continue;
      }
      this.lastApplied.set(item.inner, {
        opacity: next.opacity,
        filter: next.filter,
        pointerEvents,
        isFarside: next.isFarside,
        zIndex: next.zIndex,
      });
      item.inner.style.opacity = next.opacity;
      item.inner.style.filter = next.filter;
      item.inner.style.pointerEvents = pointerEvents;
      item.inner.classList.toggle('tja-is-farside', next.isFarside);
      item.root.style.zIndex = next.zIndex;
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
