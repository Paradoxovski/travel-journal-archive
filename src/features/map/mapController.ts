import {
  Map as MapLibreMap,
  setMaxParallelImageRequests,
  type ErrorEvent as MapLibreErrorEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapLifecycleStatus, MapTileErrorInfo } from '../../types/map';
import {
  createGlobeStyle,
  DEFAULT_GLOBE_VIEW,
  GLOBE_SKY_SPEC,
  MAP_ZOOM_LIMITS,
} from './styleConfig';

/** 全局并行图片请求上限（仅调用一次；5.16.0 .d.ts 已核验为顶层函数而非 MapOptions 属性） */
const MAX_PARALLEL_IMAGE_REQUESTS = 24;
/** 像素比封顶：兼顾清晰度与高 DPI 设备显存占用 */
const MAX_PIXEL_RATIO = 1.75;
let parallelRequestsConfigured = false;

export interface MapControllerCallbacks {
  onStatusChange?: (status: MapLifecycleStatus, message?: string) => void;
  onTileError?: (info: MapTileErrorInfo) => void;
}

/** 仅在明确支持减少动态偏好时跳过平滑过渡动画 */
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isFatalMapError(event: MapLibreErrorEvent): boolean {
  // 带有 sourceId 的报错通常为单个瓦片或在线图层网络失败，不应阻断地球交互
  const errorWithSource = event as MapLibreErrorEvent & { sourceId?: string };
  if (errorWithSource.sourceId) {
    return false;
  }

  const message = event.error?.message?.toLowerCase() ?? '';
  if (
    message.includes('tile') ||
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('status of 4') ||
    message.includes('status of 5')
  ) {
    return false;
  }

  return message.includes('webgl') || message.includes('context');
}

/**
 * MapLibre 3D Globe 生命周期控制器
 * 与 React 彻底解耦，确保单实例创建、命令式控制与完整卸载清理
 */
export class MapController {
  private map: MapLibreMap | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeRafId: number | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private destroyed = false;
  private hasEmittedReady = false;
  private readonly callbacks: MapControllerCallbacks;

  constructor(container: HTMLElement, callbacks: MapControllerCallbacks = {}) {
    this.callbacks = callbacks;
    this.callbacks.onStatusChange?.('initializing');

    if (!parallelRequestsConfigured) {
      setMaxParallelImageRequests(MAX_PARALLEL_IMAGE_REQUESTS);
      parallelRequestsConfigured = true;
    }

    const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);

    const map = new MapLibreMap({
      container,
      center: DEFAULT_GLOBE_VIEW.center,
      zoom: DEFAULT_GLOBE_VIEW.zoom,
      minZoom: MAP_ZOOM_LIMITS.minZoom,
      maxZoom: MAP_ZOOM_LIMITS.maxZoom,
      pitch: DEFAULT_GLOBE_VIEW.pitch,
      bearing: DEFAULT_GLOBE_VIEW.bearing,
      pixelRatio,
      fadeDuration: 60,
      refreshExpiredTiles: false,
      maxTileCacheSize: 512,
      attributionControl: { compact: true },
      style: createGlobeStyle(),
    });

    this.map = map;
    this.canvasEl = map.getCanvas();

    map.on('style.load', this.handleStyleLoad);
    map.on('load', this.handleMapLoad);
    map.on('error', this.handleMapError);
    this.canvasEl.addEventListener('webglcontextlost', this.handleContextLost, false);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleResize();
      });
      this.resizeObserver.observe(container);
    }
  }

  private readonly handleStyleLoad = (): void => {
    if (this.destroyed || !this.map) {
      return;
    }
    this.map.setProjection({ type: 'globe' });
    this.map.setSky(GLOBE_SKY_SPEC);
    this.markReady();
  };

  private readonly handleMapLoad = (): void => {
    if (this.destroyed) {
      return;
    }
    this.markReady();
  };

  private readonly handleMapError = (event: MapLibreErrorEvent): void => {
    if (this.destroyed) {
      return;
    }

    const errorWithSource = event as MapLibreErrorEvent & { sourceId?: string };
    const errorName =
      event.error instanceof Error ? event.error.name.toLowerCase() : '';
    const message = event.error?.message ?? '地图资源加载异常';
    const lowerMessage = message.toLowerCase();

    // 忽略因缩放/拖拽或 StrictMode 卸载取消请求而触发的正常中止错误
    if (
      errorName === 'aborterror' ||
      lowerMessage.includes('abort') ||
      lowerMessage.includes('canceled') ||
      lowerMessage.includes('cancelled')
    ) {
      return;
    }

    if (isFatalMapError(event)) {
      this.callbacks.onStatusChange?.('error', message);
      return;
    }

    this.callbacks.onTileError?.({
      sourceId: errorWithSource.sourceId,
      message,
    });
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.destroyed) {
      return;
    }
    this.callbacks.onStatusChange?.('error', 'WebGL 图形上下文已丢失，请刷新页面恢复。');
  };

  private markReady(): void {
    if (this.hasEmittedReady || this.destroyed) {
      return;
    }
    this.hasEmittedReady = true;
    this.callbacks.onStatusChange?.('ready');
  }

  private scheduleResize(): void {
    if (this.destroyed || this.resizeRafId !== null) {
      return;
    }
    this.resizeRafId = window.requestAnimationFrame(() => {
      this.resizeRafId = null;
      if (!this.destroyed && this.map) {
        this.map.resize();
      }
    });
  }

  zoomIn(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const targetZoom = Math.min(this.map.getZoom() + 1, MAP_ZOOM_LIMITS.maxZoom);
    if (prefersReducedMotion()) {
      this.map.jumpTo({ zoom: targetZoom });
    } else {
      this.map.easeTo({ zoom: targetZoom, duration: 280 });
    }
  }

  zoomOut(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const targetZoom = Math.max(this.map.getZoom() - 1, MAP_ZOOM_LIMITS.minZoom);
    if (prefersReducedMotion()) {
      this.map.jumpTo({ zoom: targetZoom });
    } else {
      this.map.easeTo({ zoom: targetZoom, duration: 280 });
    }
  }

  resetGlobeView(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const options = {
      center: DEFAULT_GLOBE_VIEW.center,
      zoom: DEFAULT_GLOBE_VIEW.zoom,
      pitch: DEFAULT_GLOBE_VIEW.pitch,
      bearing: DEFAULT_GLOBE_VIEW.bearing,
    };
    if (prefersReducedMotion()) {
      this.map.jumpTo(options);
    } else {
      this.map.easeTo({ ...options, duration: 650 });
    }
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;

    if (this.resizeRafId !== null) {
      window.cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.canvasEl) {
      this.canvasEl.removeEventListener('webglcontextlost', this.handleContextLost, false);
      this.canvasEl = null;
    }

    if (this.map) {
      this.map.off('style.load', this.handleStyleLoad);
      this.map.off('load', this.handleMapLoad);
      this.map.off('error', this.handleMapError);
      this.map.remove();
      this.map = null;
    }
  }
}
