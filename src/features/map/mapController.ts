import {
  Map as MapLibreMap,
  setMaxParallelImageRequests,
  type CameraOptions,
  type ErrorEvent as MapLibreErrorEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LocationMapCard, TripWithStops } from '../../types/domain';
import type {
  MapCameraView,
  MapInteractionState,
  MapLifecycleStatus,
  MapProjectionType,
  MapTileErrorInfo,
} from '../../types/map';
import {
  isValidMapBrowsingSnapshot,
  type MapBrowsingSnapshot,
} from '../../types/snapshot';
import type { ClusterMarkerItem } from './clusterEngine';
import { HemisphereDepthController } from './hemisphereDepth';
import {
  acquireInstantSatProtocol,
  releaseInstantSatProtocol,
} from './instantSatProtocol';
import { MarkerManager } from './markerManager';
import { syncRouteLayer } from './routeLayer';
import {
  createGlobeStyle,
  DEFAULT_GLOBE_VIEW,
  GLOBE_SKY_SPEC,
  MAP_LAYER_IDS,
  MAP_ZOOM_LIMITS,
} from './styleConfig';
import { TilePrewarmController } from './tilePrewarm';

/** 全局并行图片请求上限（仅调用一次；5.16.0 .d.ts 已核验为顶层函数而非 MapOptions 属性） */
const MAX_PARALLEL_IMAGE_REQUESTS = 24;
/** 像素比封顶：桌面端最高 2.0 保持锐利，移动端维持 1.75 兼顾显存占用 */
const MAX_PIXEL_RATIO_DESKTOP = 2.0;
const MAX_PIXEL_RATIO_MOBILE = 1.75;
/** 地球慢速自转角速度（度/秒）及生效缩放阈值 */
const AUTO_ROTATE_DEG_PER_SEC = 3.8;
const AUTO_ROTATE_MAX_ZOOM = 4.5;
/** 相机目标状态比对容差（用于跳过已处目标位置时的无效空动画） */
const CAMERA_ZOOM_EPSILON = 1e-4;
const CAMERA_ANGLE_EPSILON = 1e-3;

let parallelRequestsConfigured = false;

export interface MapControllerCallbacks {
  onStatusChange?: (status: MapLifecycleStatus, message?: string) => void;
  onTileError?: (info: MapTileErrorInfo) => void;
  onInteractionStateChange?: (state: MapInteractionState) => void;
  onLocationSelect?: (location: LocationMapCard | null) => void;
}

export interface MapControllerOptions extends MapControllerCallbacks {
  /** 挂载时直接一步恢复的有效快照（避免先闪默认全球视角再跳回） */
  initialSnapshot?: MapBrowsingSnapshot | null;
}

/** 查询当前系统是否启用减弱动态效果偏好 */
function readReducedMotionPreference(): boolean {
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
 * MapLibre 3D Globe 生命周期与基础交互控制器
 * - 与 React 彻底解耦，确保单实例创建、命令式控制与完整卸载清理
 * - 统一管理 instant-sat:// 协议引用、按需预热器、投影切换、自转与图层显隐
 */
export class MapController {
  private map: MapLibreMap | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeRafId: number | null = null;
  private spinRafId: number | null = null;
  private lastSpinTimestamp = 0;
  private isCameraAnimating = false;
  private hasCameraMoveEndListener = false;
  private canvasEl: HTMLCanvasElement | null = null;
  private reducedMotionQuery: MediaQueryList | null = null;
  private readonly prewarmController = new TilePrewarmController();
  private readonly markerManager: MarkerManager;
  private readonly hemisphereDepth: HemisphereDepthController;
  private protocolAcquired = false;
  private destroyed = false;
  private styleLoaded = false;
  private hasEmittedReady = false;
  private readonly callbacks: MapControllerCallbacks;

  private projection: MapProjectionType = 'globe';
  private reducedMotion = readReducedMotionPreference();
  private isAutoRotateEnabled = !this.reducedMotion;
  private showPhotos = true;
  private showHybridLayer = true;
  private showRouteLayer = true;
  private selectedLocationId: string | null = null;
  private currentLocations: LocationMapCard[] = [];
  private currentTrips: TripWithStops[] = [];
  private currentSelectedTripId: string | null = null;
  private pendingSnapshot: MapBrowsingSnapshot | null = null;

  constructor(container: HTMLElement, options: MapControllerOptions = {}) {
    const { initialSnapshot, ...callbacks } = options;
    this.callbacks = callbacks;
    this.callbacks.onStatusChange?.('initializing');

    const validInitialSnapshot =
      initialSnapshot && isValidMapBrowsingSnapshot(initialSnapshot)
        ? initialSnapshot
        : null;

    if (validInitialSnapshot) {
      this.projection = validInitialSnapshot.isGlobe ? 'globe' : 'mercator';
      this.showPhotos = validInitialSnapshot.activeMapLayers.showPhotos;
      this.showHybridLayer = validInitialSnapshot.activeMapLayers.showHybrid;
      this.showRouteLayer = validInitialSnapshot.activeMapLayers.showRoute;
      this.selectedLocationId = validInitialSnapshot.selectedLocationId;
      this.currentSelectedTripId = validInitialSnapshot.selectedTripId;
      this.isAutoRotateEnabled =
        !this.reducedMotion &&
        this.projection === 'globe' &&
        validInitialSnapshot.isAutoRotateEnabled;
      this.pendingSnapshot = validInitialSnapshot;
    }

    this.markerManager = new MarkerManager({
      onLocationClick: (location) => this.handleMarkerLocationClick(location),
      onClusterClick: (cluster) => this.handleMarkerClusterClick(cluster),
      onPrewarmRequest: (lng, lat) => this.prewarmAt(lng, lat),
      onPrewarmCancel: () => this.cancelPrewarm(),
    });

    this.hemisphereDepth = new HemisphereDepthController(() => ({
      items: this.markerManager.getTrackedItems(),
      center: this.map
        ? [this.map.getCenter().lng, this.map.getCenter().lat]
        : null,
      isGlobe: this.projection === 'globe',
      selectedLocationId: this.selectedLocationId,
    }));

    if (!parallelRequestsConfigured) {
      setMaxParallelImageRequests(MAX_PARALLEL_IMAGE_REQUESTS);
      parallelRequestsConfigured = true;
    }

    // 先以引用计数安全获取 instant-sat:// 协议，再初始化 MapLibre 实例
    acquireInstantSatProtocol();
    this.protocolAcquired = true;

    const isCompactViewport = window.innerWidth <= 768;
    const pixelRatioCap = isCompactViewport
      ? MAX_PIXEL_RATIO_MOBILE
      : MAX_PIXEL_RATIO_DESKTOP;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, pixelRatioCap);

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        center: validInitialSnapshot?.center ?? DEFAULT_GLOBE_VIEW.center,
        zoom: validInitialSnapshot?.zoom ?? DEFAULT_GLOBE_VIEW.zoom,
        minZoom: MAP_ZOOM_LIMITS.minZoom,
        maxZoom: MAP_ZOOM_LIMITS.maxZoom,
        pitch: validInitialSnapshot?.pitch ?? DEFAULT_GLOBE_VIEW.pitch,
        bearing: validInitialSnapshot?.bearing ?? DEFAULT_GLOBE_VIEW.bearing,
        pixelRatio,
        fadeDuration: 60,
        refreshExpiredTiles: false,
        maxTileCacheSize: 512,
        attributionControl: { compact: true },
        style: createGlobeStyle(),
      });
    } catch (error) {
      // 实例化失败时立刻释放已获取的协议引用，避免计数泄漏
      releaseInstantSatProtocol();
      this.protocolAcquired = false;
      throw error;
    }

    this.map = map;
    this.canvasEl = map.getCanvas();

    map.on('style.load', this.handleStyleLoad);
    map.on('load', this.handleMapLoad);
    map.on('error', this.handleMapError);
    map.on('move', this.handleMapMove);
    map.on('zoomend', this.handleMapZoomEnd);
    map.on('click', this.handleMapClick);
    map.on('dragstart', this.handleUserInteraction);
    map.on('mousedown', this.handleUserInteraction);
    map.on('touchstart', this.handleUserInteraction);
    map.on('wheel', this.handleUserInteraction);
    this.canvasEl.addEventListener('webglcontextlost', this.handleContextLost, false);

    if (typeof window !== 'undefined' && window.matchMedia) {
      this.reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.reducedMotionQuery.matches;
      if (this.reducedMotion) {
        this.isAutoRotateEnabled = false;
      }
      this.reducedMotionQuery.addEventListener('change', this.handleReducedMotionChange);
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleResize();
      });
      this.resizeObserver.observe(container);
    }

    this.emitInteractionState();
  }

  getInteractionState(): MapInteractionState {
    return {
      projection: this.projection,
      isAutoRotateEnabled: this.isAutoRotateEnabled,
      reducedMotion: this.reducedMotion,
      selectedLocationId: this.selectedLocationId,
      layers: {
        showPhotos: this.showPhotos,
        showHybrid: this.showHybridLayer,
        showRoute: this.showRouteLayer,
      },
    };
  }

  private emitInteractionState(): void {
    if (this.destroyed) {
      return;
    }
    this.callbacks.onInteractionStateChange?.(this.getInteractionState());
  }

  private readonly handleStyleLoad = (): void => {
    if (this.destroyed || !this.map) {
      return;
    }
    this.styleLoaded = true;
    if (this.pendingSnapshot) {
      const snap = this.pendingSnapshot;
      this.pendingSnapshot = null;
      this.applySnapshotToMap(snap);
    } else {
      this.applyProjectionToMap();
      this.applyHybridVisibilityToMap();
      this.syncRoutesToMap();
      this.syncMarkersToMap(true);
      this.syncAutoRotateLoop();
    }
    this.markReady();
  };

  private readonly handleMapMove = (): void => {
    if (this.destroyed) {
      return;
    }
    this.hemisphereDepth.scheduleUpdate();
  };

  private readonly handleMapZoomEnd = (): void => {
    if (this.destroyed) {
      return;
    }
    this.syncMarkersToMap(false);
    this.hemisphereDepth.scheduleUpdate();
  };

  private readonly handleMapClick = (): void => {
    if (this.destroyed || this.selectedLocationId === null) {
      return;
    }
    this.selectedLocationId = null;
    this.markerManager.syncSelection(null);
    this.hemisphereDepth.updateNow();
    this.callbacks.onLocationSelect?.(null);
    this.emitInteractionState();
  };

  private handleMarkerLocationClick(location: LocationMapCard): void {
    if (this.destroyed || !this.map) {
      return;
    }
    // 点击地点卡视为明确用户交互：按既定规则关闭自动旋转并复用动画协调器平滑飞向目标
    if (this.isAutoRotateEnabled) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
    }
    this.selectedLocationId = location.id;
    this.markerManager.syncSelection(location.id);
    this.hemisphereDepth.updateNow();
    this.callbacks.onLocationSelect?.(location);
    this.emitInteractionState();

    const targetZoom = Math.min(
      Math.max(this.map.getZoom(), 5.8),
      MAP_ZOOM_LIMITS.maxZoom
    );
    this.runCameraTransition(
      {
        center: [location.lng, location.lat],
        zoom: targetZoom,
        pitch: 22,
      },
      650
    );
  }

  private handleMarkerClusterClick(cluster: ClusterMarkerItem): void {
    if (this.destroyed || !this.map) {
      return;
    }
    if (this.isAutoRotateEnabled) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
      this.emitInteractionState();
    }
    const targetZoom = Math.min(cluster.expandZoom, MAP_ZOOM_LIMITS.maxZoom);
    this.runCameraTransition(
      {
        center: cluster.lnglat,
        zoom: targetZoom,
        pitch: 20,
      },
      650
    );
  }

  private syncRoutesToMap(): void {
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    syncRouteLayer(
      this.map,
      this.currentTrips,
      this.currentSelectedTripId,
      this.showRouteLayer
    );
  }

  private syncMarkersToMap(force: boolean): void {
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    const updated = this.markerManager.sync(this.map, this.currentLocations, {
      zoom: this.map.getZoom(),
      showPhotos: this.showPhotos,
      selectedLocationId: this.selectedLocationId,
      force,
    });
    if (updated || force) {
      this.hemisphereDepth.updateNow();
    }
  }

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

    // 忽略因缩放/拖拽、按需预热取消或 StrictMode 卸载触发的正常中止错误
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

  private readonly handleUserInteraction = (): void => {
    if (this.destroyed || !this.isAutoRotateEnabled) {
      return;
    }
    // 用户拖拽、按压或滚轮缩放时立即暂停自转并通知 UI 同步状态
    this.isAutoRotateEnabled = false;
    this.stopAutoRotateLoop();
    this.emitInteractionState();
  };

  private readonly handleReducedMotionChange = (event: MediaQueryListEvent): void => {
    if (this.destroyed) {
      return;
    }
    this.reducedMotion = event.matches;
    if (this.reducedMotion && this.isAutoRotateEnabled) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
    }
    this.emitInteractionState();
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.destroyed) {
      return;
    }
    this.clearCameraAnimationListener();
    this.isCameraAnimating = false;
    this.stopAutoRotateLoop();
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

  private applyProjectionToMap(): void {
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    this.map.setProjection({ type: this.projection });
    if (this.projection === 'globe') {
      this.map.setSky(GLOBE_SKY_SPEC);
    }
  }

  private applyHybridVisibilityToMap(): void {
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    const visibility = this.showHybridLayer ? 'visible' : 'none';
    if (this.map.getLayer(MAP_LAYER_IDS.roads)) {
      this.map.setLayoutProperty(MAP_LAYER_IDS.roads, 'visibility', visibility);
    }
    if (this.map.getLayer(MAP_LAYER_IDS.labels)) {
      this.map.setLayoutProperty(MAP_LAYER_IDS.labels, 'visibility', visibility);
    }
  }

  private stopAutoRotateLoop(): void {
    if (this.spinRafId !== null) {
      window.cancelAnimationFrame(this.spinRafId);
      this.spinRafId = null;
    }
  }

  private clearCameraAnimationListener(): void {
    if (this.hasCameraMoveEndListener && this.map) {
      this.map.off('moveend', this.handleCameraMoveEnd);
    }
    this.hasCameraMoveEndListener = false;
  }

  private readonly handleCameraMoveEnd = (): void => {
    this.clearCameraAnimationListener();
    this.isCameraAnimating = false;
    if (this.destroyed) {
      return;
    }
    // 相机缓动结束或被外部中断后，按当前最新状态决定是否恢复自动旋转：
    // 若动画期间用户已拖拽、手动关闭自转、切换至 Mercator 或启用减弱动态，syncAutoRotateLoop 将保持停止
    this.syncAutoRotateLoop();
  };

  /**
   * 协调相机缓动动画与地球自动旋转循环：
   * - 启动 easeTo 前先暂停 rAF 自转循环（绝不修改用户 isAutoRotateEnabled 设置）
   * - 复用单一 moveend 监听并在连续动画时先摘除旧监听，防止中止旧动画的同步 moveend 误触发恢复
   * - 借助已核验的 MapLibre 5.16.0 map.isEasing() 兜底处理同步完成的动画，防止永久暂停
   */
  private runCameraTransition(cameraOptions: CameraOptions, duration: number): void {
    if (this.destroyed || !this.map) {
      return;
    }

    if (this.reducedMotion) {
      this.clearCameraAnimationListener();
      this.isCameraAnimating = false;
      this.map.jumpTo(cameraOptions);
      return;
    }

    this.clearCameraAnimationListener();
    this.isCameraAnimating = true;
    this.stopAutoRotateLoop();

    this.map.easeTo({ ...cameraOptions, duration });

    if (this.map.isEasing()) {
      this.hasCameraMoveEndListener = true;
      this.map.on('moveend', this.handleCameraMoveEnd);
    } else {
      this.isCameraAnimating = false;
      this.syncAutoRotateLoop();
    }
  }

  private syncAutoRotateLoop(): void {
    this.stopAutoRotateLoop();

    if (
      this.destroyed ||
      !this.map ||
      !this.styleLoaded ||
      this.reducedMotion ||
      !this.isAutoRotateEnabled ||
      this.projection !== 'globe' ||
      this.isCameraAnimating
    ) {
      return;
    }

    this.lastSpinTimestamp = performance.now();

    const step = (now: number) => {
      if (
        this.destroyed ||
        !this.map ||
        !this.isAutoRotateEnabled ||
        this.reducedMotion ||
        this.projection !== 'globe' ||
        this.isCameraAnimating
      ) {
        this.spinRafId = null;
        return;
      }

      const dt = Math.min(Math.max((now - this.lastSpinTimestamp) / 1000, 0), 0.1);
      this.lastSpinTimestamp = now;

      if (this.map.getZoom() < AUTO_ROTATE_MAX_ZOOM) {
        const center = this.map.getCenter();
        const nextLng = ((center.lng + dt * AUTO_ROTATE_DEG_PER_SEC + 180) % 360) - 180;
        this.map.jumpTo({ center: [nextLng, center.lat] });
      }

      this.spinRafId = window.requestAnimationFrame(step);
    };

    this.spinRafId = window.requestAnimationFrame(step);
  }

  /** 在 Globe 与 Mercator 之间原地切换投影，不重建样式 */
  setProjection(nextProjection: MapProjectionType): void {
    if (this.destroyed || this.projection === nextProjection) {
      return;
    }
    this.projection = nextProjection;
    if (nextProjection === 'mercator' && this.isAutoRotateEnabled) {
      // 切换至 2D 平面投影时自动暂停地球自转，保持状态一致
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
    }
    this.applyProjectionToMap();
    this.hemisphereDepth.updateNow();
    this.syncAutoRotateLoop();
    this.emitInteractionState();
  }

  /** 控制地球慢速自转开关（严格遵守 prefers-reduced-motion 与 Globe 投影前提） */
  setAutoRotate(enabled: boolean): void {
    if (this.destroyed) {
      return;
    }
    if (enabled && (this.reducedMotion || this.projection !== 'globe')) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
      this.emitInteractionState();
      return;
    }
    if (this.isAutoRotateEnabled === enabled) {
      return;
    }
    this.isAutoRotateEnabled = enabled;
    this.syncAutoRotateLoop();
    this.emitInteractionState();
  }

  /** 同步公开地点挂卡与已发布旅程数据，原地更新而不重建 Map 实例 */
  syncData(
    locations: readonly LocationMapCard[],
    trips: readonly TripWithStops[],
    selectedTripId: string | null = null
  ): void {
    if (this.destroyed) {
      return;
    }
    this.currentLocations = locations.slice();
    this.currentTrips = trips.slice();
    this.currentSelectedTripId = selectedTripId;

    // 数据已加载但尚无选中通知时保持既有快照选择，避免在数据到达前误清 selectedLocationId
    if (
      this.currentLocations.length > 0 &&
      this.selectedLocationId &&
      !this.currentLocations.some((loc) => loc.id === this.selectedLocationId)
    ) {
      this.selectedLocationId = null;
      this.callbacks.onLocationSelect?.(null);
      this.emitInteractionState();
    }

    this.syncRoutesToMap();
    this.syncMarkersToMap(false);
  }

  /** 捕获当前地图相机参数（供离开页面前拼装 TD-08 MapBrowsingSnapshot） */
  captureCameraView(): MapCameraView | null {
    if (this.destroyed || !this.map) {
      return null;
    }
    const center = this.map.getCenter();
    return {
      center: [center.lng, center.lat],
      zoom: this.map.getZoom(),
      pitch: this.map.getPitch(),
      bearing: this.map.getBearing(),
    };
  }

  private applySnapshotToMap(snapshot: MapBrowsingSnapshot): void {
    if (this.destroyed || !this.map) {
      return;
    }
    this.clearCameraAnimationListener();
    this.isCameraAnimating = false;
    this.stopAutoRotateLoop();

    this.projection = snapshot.isGlobe ? 'globe' : 'mercator';
    this.showPhotos = snapshot.activeMapLayers.showPhotos;
    this.showHybridLayer = snapshot.activeMapLayers.showHybrid;
    this.showRouteLayer = snapshot.activeMapLayers.showRoute;
    this.currentSelectedTripId = snapshot.selectedTripId;
    this.selectedLocationId = snapshot.selectedLocationId;
    this.isAutoRotateEnabled =
      !this.reducedMotion &&
      this.projection === 'globe' &&
      snapshot.isAutoRotateEnabled;

    this.applyProjectionToMap();
    this.map.jumpTo({
      center: snapshot.center,
      zoom: snapshot.zoom,
      pitch: snapshot.pitch,
      bearing: snapshot.bearing,
    });
    this.applyHybridVisibilityToMap();
    this.syncRoutesToMap();
    this.syncMarkersToMap(true);
    this.hemisphereDepth.updateNow();
    this.syncAutoRotateLoop();
    this.emitInteractionState();
  }

  /** 校验并一次性恢复 TD-08 浏览状态快照 */
  restoreSnapshot(snapshot: MapBrowsingSnapshot): boolean {
    if (this.destroyed || !isValidMapBrowsingSnapshot(snapshot)) {
      return false;
    }
    if (!this.map || !this.styleLoaded) {
      this.pendingSnapshot = snapshot;
      return true;
    }
    this.applySnapshotToMap(snapshot);
    return true;
  }

  /** 按地点 UUID 选中并平滑聚焦该地点（找不到则返回 false 交由调用方回退） */
  focusLocationById(locationId: string): boolean {
    if (this.destroyed || !this.map) {
      return false;
    }
    const target = this.currentLocations.find((loc) => loc.id === locationId);
    if (!target) {
      return false;
    }
    this.handleMarkerLocationClick(target);
    return true;
  }

  /** 切换旅程筛选后平滑飞向旅程站点范围（null 则重置全球视角） */
  flyToTrip(trip: TripWithStops | null): void {
    if (this.destroyed || !this.map) {
      return;
    }
    if (!trip || trip.stops.length === 0) {
      this.resetGlobeView();
      return;
    }

    if (this.isAutoRotateEnabled) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
      this.emitInteractionState();
    }

    let sumSinLng = 0;
    let sumCosLng = 0;
    let sumLat = 0;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (const stop of trip.stops) {
      const rad = (stop.lng * Math.PI) / 180;
      sumSinLng += Math.sin(rad);
      sumCosLng += Math.cos(rad);
      sumLat += stop.lat;
      minLat = Math.min(minLat, stop.lat);
      maxLat = Math.max(maxLat, stop.lat);
      minLng = Math.min(minLng, stop.lng);
      maxLng = Math.max(maxLng, stop.lng);
    }

    const centerLng = (Math.atan2(sumSinLng, sumCosLng) * 180) / Math.PI;
    const centerLat = sumLat / trip.stops.length;
    const latSpan = maxLat - minLat;
    const lngSpan = Math.min(maxLng - minLng, 360 - (maxLng - minLng));
    const maxSpan = Math.max(latSpan, lngSpan);
    const targetZoom =
      maxSpan > 60 ? 2.15 : maxSpan > 20 ? 3.2 : maxSpan > 6 ? 4.8 : 6.0;

    this.runCameraTransition(
      {
        center: [centerLng, centerLat],
        zoom: targetZoom,
        pitch: maxSpan > 20 ? 12 : 20,
      },
      650
    );
  }

  /** 切换球面照片挂卡模式与极简点模式 */
  setPhotosVisible(visible: boolean): void {
    if (this.destroyed || this.showPhotos === visible) {
      return;
    }
    this.showPhotos = visible;
    this.syncMarkersToMap(true);
    this.emitInteractionState();
  }

  /** 通过 setLayoutProperty 原地切换路网与地名标注显隐，绝不重建样式 */
  setHybridLayerVisible(visible: boolean): void {
    if (this.destroyed || this.showHybridLayer === visible) {
      return;
    }
    this.showHybridLayer = visible;
    this.applyHybridVisibilityToMap();
    this.emitInteractionState();
  }

  /** 原地切换旅程轨迹虚线显隐，绝不重建样式 */
  setRouteVisible(visible: boolean): void {
    if (this.destroyed || this.showRouteLayer === visible) {
      return;
    }
    this.showRouteLayer = visible;
    this.syncRoutesToMap();
    this.emitInteractionState();
  }

  /** 命令式设置或清除当前选中地点 ID */
  selectLocation(locationId: string | null): void {
    if (this.destroyed || this.selectedLocationId === locationId) {
      return;
    }
    this.selectedLocationId = locationId;
    this.markerManager.syncSelection(locationId);
    this.hemisphereDepth.updateNow();
    const matched = locationId
      ? (this.currentLocations.find((loc) => loc.id === locationId) ?? null)
      : null;
    this.callbacks.onLocationSelect?.(matched);
    this.emitInteractionState();
  }

  /** 按需预热指定坐标周边 Z6–Z7 瓦片（仅由交互触发，初始化阶段绝不调用） */
  prewarmAt(lng: number, lat: number): void {
    if (this.destroyed) {
      return;
    }
    void this.prewarmController.prewarmAt(lng, lat);
  }

  /** 取消当前尚未完成的预热任务 */
  cancelPrewarm(): void {
    this.prewarmController.cancel();
  }

  zoomIn(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const currentZoom = this.map.getZoom();
    const targetZoom = Math.min(currentZoom + 1, MAP_ZOOM_LIMITS.maxZoom);
    if (Math.abs(targetZoom - currentZoom) <= CAMERA_ZOOM_EPSILON) {
      return;
    }
    this.runCameraTransition({ zoom: targetZoom }, 280);
  }

  zoomOut(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const currentZoom = this.map.getZoom();
    const targetZoom = Math.max(currentZoom - 1, MAP_ZOOM_LIMITS.minZoom);
    if (Math.abs(targetZoom - currentZoom) <= CAMERA_ZOOM_EPSILON) {
      return;
    }
    this.runCameraTransition({ zoom: targetZoom }, 280);
  }

  resetGlobeView(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const center = this.map.getCenter();
    const lngDiff = Math.abs(
      (((center.lng - DEFAULT_GLOBE_VIEW.center[0] + 540) % 360) - 180)
    );
    const latDiff = Math.abs(center.lat - DEFAULT_GLOBE_VIEW.center[1]);
    const zoomDiff = Math.abs(this.map.getZoom() - DEFAULT_GLOBE_VIEW.zoom);
    const pitchDiff = Math.abs(this.map.getPitch() - DEFAULT_GLOBE_VIEW.pitch);
    const bearingDiff = Math.abs(
      (((this.map.getBearing() - DEFAULT_GLOBE_VIEW.bearing + 540) % 360) - 180)
    );

    const alreadyAtDefaultView =
      lngDiff <= CAMERA_ANGLE_EPSILON &&
      latDiff <= CAMERA_ANGLE_EPSILON &&
      zoomDiff <= CAMERA_ZOOM_EPSILON &&
      pitchDiff <= CAMERA_ANGLE_EPSILON &&
      bearingDiff <= CAMERA_ANGLE_EPSILON;

    if (alreadyAtDefaultView && !this.isCameraAnimating && !this.map.isEasing()) {
      return;
    }

    this.runCameraTransition(
      {
        center: DEFAULT_GLOBE_VIEW.center,
        zoom: DEFAULT_GLOBE_VIEW.zoom,
        pitch: DEFAULT_GLOBE_VIEW.pitch,
        bearing: DEFAULT_GLOBE_VIEW.bearing,
      },
      650
    );
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.isCameraAnimating = false;

    this.prewarmController.destroy();
    this.hemisphereDepth.destroy();
    this.markerManager.destroy();
    this.clearCameraAnimationListener();
    this.stopAutoRotateLoop();

    if (this.resizeRafId !== null) {
      window.cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.reducedMotionQuery) {
      this.reducedMotionQuery.removeEventListener(
        'change',
        this.handleReducedMotionChange
      );
      this.reducedMotionQuery = null;
    }

    if (this.canvasEl) {
      this.canvasEl.removeEventListener('webglcontextlost', this.handleContextLost, false);
      this.canvasEl = null;
    }

    if (this.map) {
      this.map.off('style.load', this.handleStyleLoad);
      this.map.off('load', this.handleMapLoad);
      this.map.off('error', this.handleMapError);
      this.map.off('move', this.handleMapMove);
      this.map.off('zoomend', this.handleMapZoomEnd);
      this.map.off('click', this.handleMapClick);
      this.map.off('dragstart', this.handleUserInteraction);
      this.map.off('mousedown', this.handleUserInteraction);
      this.map.off('touchstart', this.handleUserInteraction);
      this.map.off('wheel', this.handleUserInteraction);
      this.map.remove();
      this.map = null;
    }

    // 先完成 map.remove() 再释放协议引用，避免销毁瞬间回调异常
    if (this.protocolAcquired) {
      releaseInstantSatProtocol();
      this.protocolAcquired = false;
    }
  }
}
