import {
  Map as MapLibreMap,
  setMaxParallelImageRequests,
  type ErrorEvent as MapLibreErrorEvent,
  type JumpToOptions,
  type MapMouseEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LocationMapCard, TripWithStops } from '../../types/domain';
import type {
  MapCameraTelemetry,
  MapCameraView,
  MapInteractionState,
  MapLifecycleStatus,
  MapPreloadProgress,
  MapProjectionType,
  MapTileErrorInfo,
  ScreenObstacleRect,
} from '../../types/map';
import {
  isValidMapBrowsingSnapshot,
  type MapBrowsingSnapshot,
} from '../../types/snapshot';
import {
  acquireCloudsProtocol,
  releaseCloudsProtocol,
  warmCoverCloudTiles,
} from './cloudsProtocol';
import type { ClusterMarkerItem } from './clusterEngine';
import { HemisphereDepthController } from './hemisphereDepth';
import {
  acquireInstantSatProtocol,
  releaseInstantSatProtocol,
  warmInstantSatStartupTiles,
} from './instantSatProtocol';
import {
  computeMarkerCollisionLayout,
  type ProjectedMarkerCandidate,
} from './markerCollision';
import { MarkerManager } from './markerManager';
import { syncRouteLayer } from './routeLayer';
import {
  computeCoverCameraPose,
  COVER_GLOBE_VIEW,
  createGlobeStyle,
  DEFAULT_GLOBE_VIEW,
  GLOBAL_RESET_VIEW,
  GLOBE_LIGHT_SPEC,
  GLOBE_SKY_SPEC,
  MAP_LAYER_IDS,
  MAP_SOURCE_IDS,
  MAP_ZOOM_LIMITS,
  ZERO_CAMERA_PADDING,
} from './styleConfig';
import {
  ensureTerrainLayersMounted,
  probePublicDemAvailability,
  syncTerrainState,
  TERRAIN_SOURCE_ID,
  HILLSHADE_SOURCE_ID,
} from './terrainSupport';
import { lngLatToTile, TilePrewarmController } from './tilePrewarm';

/** 全局并行图片请求上限（对齐 v3_2_2.html 32 并发；5.24.2 .d.ts 核验为顶层函数） */
const MAX_PARALLEL_IMAGE_REQUESTS = 32;
/** 像素比封顶（对齐 v3_2_2.html 1.75，高分屏下大幅减轻 GPU 填充率并杜绝卡顿） */
const MAX_PIXEL_RATIO_DESKTOP = 1.75;
const MAX_PIXEL_RATIO_MOBILE = 1.5;
/** 地球慢速自转角速度（度/秒）按远近缩放分级调整 */
const AUTO_ROTATE_MAX_ZOOM = 4.5;
const CAMERA_ZOOM_EPSILON = 1e-4;
const CAMERA_ANGLE_EPSILON = 1e-3;

let parallelRequestsConfigured = false;

export interface MapControllerCallbacks {
  onStatusChange?: (status: MapLifecycleStatus, message?: string) => void;
  onTileError?: (info: MapTileErrorInfo) => void;
  onInteractionStateChange?: (state: MapInteractionState) => void;
  onLocationSelect?: (location: LocationMapCard | null) => void;
  onCameraTelemetry?: (telemetry: MapCameraTelemetry) => void;
  onPreloadProgress?: (progress: MapPreloadProgress) => void;
  onCoverGlobeClick?: (lnglat: [number, number]) => void;
  onRequestReturnToCover?: () => void;
}

export interface MapControllerOptions extends MapControllerCallbacks {
  /** 挂载时直接一步恢复的有效快照（避免先闪默认全球视角再跳回） */
  initialSnapshot?: MapBrowsingSnapshot | null;
  /** 是否以封面态初始化（锁定滚轮缩放、可自由拖拽旋转） */
  initialCoverMode?: boolean;
  /** 开场预加载幕布是否仍在显示（期间暂停自转以优先完成首屏瓦片预渲染） */
  initialIntroActive?: boolean;
}

function readReducedMotionPreference(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isFatalMapError(event: MapLibreErrorEvent): boolean {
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
 * MapLibre 3D Globe 生命周期、视觉增强与高级交互控制器
 * - 统一管理 instant-sat://、clouds://、非阻塞 DEM/Hillshade、通用屏幕空间挂卡避让
 * - 支持封面态锁定缩放与点击飞入、最小缩放继续外滑两档回封面、当前经纬度中心 zoom 2.55 复位、飞行可立即打断
 * - 监听页面可见性与 WebGL 上下文丢失/恢复
 */
export class MapController {
  private map: MapLibreMap | null = null;
  private containerEl: HTMLElement;
  private resizeObserver: ResizeObserver | null = null;
  private resizeRafId: number | null = null;
  private collisionRafId: number | null = null;
  private spinRafId: number | null = null;
  private lastSpinTimestamp = 0;
  private isCameraAnimating = false;
  private cameraFlightSeq = 0;
  private hasCameraMoveEndListener = false;
  private canvasEl: HTMLCanvasElement | null = null;
  private reducedMotionQuery: MediaQueryList | null = null;
  private readonly prewarmController = new TilePrewarmController();
  private readonly markerManager: MarkerManager;
  private readonly hemisphereDepth: HemisphereDepthController;
  private protocolAcquired = false;
  private cloudsProtocolAcquired = false;
  private destroyed = false;
  private styleLoaded = false;
  private hasEmittedReady = false;
  private hasStartedPreload = false;
  private introActive = false;
  private preloadIdleTimerId: ReturnType<typeof setTimeout> | null = null;
  private readonly callbacks: MapControllerCallbacks;

  private projection: MapProjectionType = 'globe';
  private reducedMotion = readReducedMotionPreference();
  private isAutoRotateEnabled = !this.reducedMotion;
  private savedGlobePitch = DEFAULT_GLOBE_VIEW.pitch;
  private savedGlobeBearing = DEFAULT_GLOBE_VIEW.bearing;
  private savedGlobeAutoRotate = !this.reducedMotion;
  private isCoverMode = false;
  private showPhotos = true;
  private showHybridLayer = true;
  private showRouteLayer = true;
  private showCloudsLayer = true;
  private cloudsUserOverrideInExplore: boolean | null = null;
  private showTerrainLayer = true;
  private baseWarmAbortController: AbortController | null = null;
  private terrainAvailable = false;
  private cloudsAvailable = false;
  private selectedLocationId: string | null = null;
  private currentLocations: LocationMapCard[] = [];
  private currentTrips: TripWithStops[] = [];
  private currentSelectedTripId: string | null = null;
  private pendingSnapshot: MapBrowsingSnapshot | null = null;
  private obstacleRects: ScreenObstacleRect[] = [];
  private minZoomOutWheelHits = 0;
  private lastMinZoomWheelAt = 0;
  private pointerDownPos: { x: number; y: number } | null = null;

  constructor(container: HTMLElement, options: MapControllerOptions = {}) {
    const {
      initialSnapshot,
      initialCoverMode = false,
      initialIntroActive = false,
      ...callbacks
    } = options;
    this.containerEl = container;
    this.callbacks = callbacks;
    this.introActive = initialIntroActive;
    this.callbacks.onStatusChange?.('initializing');
    this.callbacks.onPreloadProgress?.({
      progress: 12,
      stage: '正在初始化 WebGL 3D 卫星引擎…',
      ready: false,
    });

    const validInitialSnapshot =
      initialSnapshot && isValidMapBrowsingSnapshot(initialSnapshot)
        ? initialSnapshot
        : null;

    this.isCoverMode = !validInitialSnapshot && initialCoverMode;

    if (validInitialSnapshot) {
      this.projection = validInitialSnapshot.isGlobe ? 'globe' : 'mercator';
      this.showPhotos = validInitialSnapshot.activeMapLayers.showPhotos;
      this.showHybridLayer = validInitialSnapshot.activeMapLayers.showHybrid;
      this.showRouteLayer = validInitialSnapshot.activeMapLayers.showRoute;
      this.showCloudsLayer = validInitialSnapshot.activeMapLayers.showClouds ?? true;
      this.showTerrainLayer = validInitialSnapshot.activeMapLayers.showTerrain ?? true;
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

    acquireInstantSatProtocol();
    this.protocolAcquired = true;
    this.cloudsAvailable = acquireCloudsProtocol();
    this.cloudsProtocolAcquired = this.cloudsAvailable;

    const isCompactViewport = window.innerWidth <= 768;
    const pixelRatioCap = isCompactViewport
      ? MAX_PIXEL_RATIO_MOBILE
      : MAX_PIXEL_RATIO_DESKTOP;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, pixelRatioCap);

    const coverInitialPose = computeCoverCameraPose(
      container.clientHeight || window.innerHeight,
      isCompactViewport
    );

    const startPose = validInitialSnapshot
      ? {
          center: validInitialSnapshot.center,
          zoom: validInitialSnapshot.zoom,
          pitch: validInitialSnapshot.pitch,
          bearing: validInitialSnapshot.bearing,
        }
      : this.isCoverMode
        ? coverInitialPose
        : DEFAULT_GLOBE_VIEW;

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        center: startPose.center,
        zoom: startPose.zoom,
        minZoom: MAP_ZOOM_LIMITS.minZoom,
        maxZoom: MAP_ZOOM_LIMITS.maxZoom,
        pitch: startPose.pitch,
        bearing: startPose.bearing,
        pixelRatio,
        fadeDuration: 60,
        refreshExpiredTiles: false,
        maxTileCacheSize: 2048,
        attributionControl: { compact: true },
        style: createGlobeStyle({ enableCloudsSource: this.cloudsAvailable }),
      });
    } catch (error) {
      releaseInstantSatProtocol();
      this.protocolAcquired = false;
      if (this.cloudsProtocolAcquired) {
        releaseCloudsProtocol();
        this.cloudsProtocolAcquired = false;
      }
      throw error;
    }

    this.map = map;
    this.canvasEl = map.getCanvas();

    if (this.isCoverMode) {
      // 原生设置顶部大 padding 让巨大地球从屏幕下方升起，保证坐标系与拖拽/准星 100% 精准
      map.setPadding(coverInitialPose.padding);
      map.scrollZoom.disable();
      map.doubleClickZoom.disable();
    }
    this.syncDragRotateCapability();

    map.on('style.load', this.handleStyleLoad);
    map.on('load', this.handleMapLoad);
    map.on('error', this.handleMapError);
    map.on('movestart', this.handleMapMoveStart);
    map.on('move', this.handleMapMove);
    map.on('moveend', this.handleMapMoveEnd);
    map.on('zoomend', this.handleMapZoomEnd);
    map.on('click', this.handleMapClick);
    map.on('dragstart', this.handleUserInteraction);
    map.on('mousedown', this.handlePointerDown);
    map.on('touchstart', this.handleUserInteraction);
    map.on('wheel', this.handleUserInteraction);

    this.canvasEl.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvasEl.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    this.containerEl.addEventListener('wheel', this.handleContainerWheel, { passive: true });
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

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

    this.emitCameraTelemetry();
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
        showClouds: this.isCoverMode
          ? this.showCloudsLayer
          : (this.cloudsUserOverrideInExplore ?? false),
        showTerrain: this.showTerrainLayer,
      },
      terrainAvailable: this.terrainAvailable,
      cloudsAvailable: this.cloudsAvailable,
      zoom: this.map ? Number(this.map.getZoom().toFixed(2)) : DEFAULT_GLOBE_VIEW.zoom,
    };
  }

  private emitInteractionState(): void {
    if (this.destroyed) {
      return;
    }
    this.callbacks.onInteractionStateChange?.(this.getInteractionState());
  }

  private emitCameraTelemetry(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const center = this.map.getCenter();
    this.callbacks.onCameraTelemetry?.({
      lng: center.lng,
      lat: center.lat,
      zoom: this.map.getZoom(),
      pitch: this.map.getPitch(),
      bearing: this.map.getBearing(),
    });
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
      if (this.isCoverMode) {
        const pose = computeCoverCameraPose(
          this.containerEl.clientHeight || window.innerHeight,
          window.innerWidth <= 768,
          [this.map.getCenter().lng, this.map.getCenter().lat]
        );
        this.map.jumpTo(pose);
      }
      this.applyHybridVisibilityToMap();
      this.applyCloudsVisibilityToMap();
      this.syncRoutesToMap();
      this.syncMarkersToMap(true);
      this.syncAutoRotateLoop();
    }
    this.markReady();
    void this.initTerrainNonBlocking();
    // 启动真实前置预加载管线（Z0–Z2 全球 21 张 + 封面/探索中心 Z3–Z4 + 云层 Z1–Z2 + 首帧 idle 校验）
    this.startStartupPreload();
  };

  /** 构建首屏封面与默认探索中心的高优先级预加载瓦片列表（去重且严格控制规模） */
  private collectStartupExtraSatTiles() {
    const coords = [];
    const seen = new Set<string>();
    const addSquare = (lng: number, lat: number, z: number, radius: number) => {
      const n = 1 << z;
      const center = lngLatToTile(lng, lat, z);
      for (let dx = -radius; dx <= radius; dx += 1) {
        for (let dy = -radius; dy <= radius; dy += 1) {
          const x = (((center.x + dx) % n) + n) % n;
          const y = center.y + dy;
          if (y < 0 || y >= n) continue;
          const key = `${z}/${x}/${y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          coords.push({ z, x, y });
        }
      }
    };

    // 封面主视角 [96, 26]：Z3 周围 3x3 (9张) + Z4 中心 2x2 近似 (1张中心及相邻)
    addSquare(COVER_GLOBE_VIEW.center[0], COVER_GLOBE_VIEW.center[1], 3, 1);
    const coverZ4 = lngLatToTile(COVER_GLOBE_VIEW.center[0], COVER_GLOBE_VIEW.center[1], 4);
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const n = 1 << 4;
      const x = (((coverZ4.x + dx) % n) + n) % n;
      const y = Math.max(0, Math.min(n - 1, coverZ4.y + dy));
      const key = `4/${x}/${y}`;
      if (!seen.has(key)) {
        seen.add(key);
        coords.push({ z: 4, x, y });
      }
    }

    // 默认探索中心 [104, 32]：补充东侧日本/东亚方向 Z3 瓦片，确保进入档案馆瞬间清晰
    addSquare(DEFAULT_GLOBE_VIEW.center[0], DEFAULT_GLOBE_VIEW.center[1], 3, 1);
    return coords;
  }

  private startStartupPreload(): void {
    if (this.destroyed || this.hasStartedPreload) {
      return;
    }
    this.hasStartedPreload = true;
    this.baseWarmAbortController?.abort();
    const controller = new AbortController();
    this.baseWarmAbortController = controller;

    const extraSatCoords = this.collectStartupExtraSatTiles();
    let satDone = 0;
    let satTotal = 21 + extraSatCoords.length;
    let cloudDone = 0;
    let cloudTotal = this.cloudsAvailable ? 20 : 0;

    const report = (stage?: string) => {
      if (this.destroyed) return;
      const total = Math.max(1, satTotal + cloudTotal);
      const ratio = Math.max(0, Math.min(1, (satDone + cloudDone) / total));
      const pct = Math.round(26 + ratio * 66);
      this.callbacks.onPreloadProgress?.({
        progress: pct,
        stage:
          stage ??
          `正在预加载全球底图与球面云层（${satDone + cloudDone}/${total}）…`,
        ready: false,
      });
    };

    report('正在预加载全球卫星瓦片与球面云层…');

    const satTask = warmInstantSatStartupTiles(
      extraSatCoords,
      (done, total) => {
        satDone = done;
        satTotal = total;
        report();
      },
      controller.signal
    );

    const cloudTask = this.cloudsAvailable
      ? warmCoverCloudTiles(controller.signal, (done, total) => {
          cloudDone = done;
          cloudTotal = total;
          report();
        })
      : Promise.resolve();

    void Promise.all([satTask, cloudTask]).then(() => {
      if (this.destroyed || controller.signal.aborted) {
        return;
      }
      this.callbacks.onPreloadProgress?.({
        progress: 94,
        stage: '正在完成地球首帧合成渲染…',
        ready: false,
      });

      let finished = false;
      const finalize = () => {
        if (finished || this.destroyed) return;
        finished = true;
        if (this.preloadIdleTimerId !== null) {
          clearTimeout(this.preloadIdleTimerId);
          this.preloadIdleTimerId = null;
        }
        this.callbacks.onPreloadProgress?.({
          progress: 100,
          stage: '卫星底图与球面云层预渲染完成',
          ready: true,
        });
      };

      if (this.map && !this.map.isMoving()) {
        this.map.once('idle', finalize);
      }
      this.preloadIdleTimerId = setTimeout(finalize, 680);
    });
  }

  /** 非阻塞初始化公开 DEM 与山体阴影，失败时静默降级不影响地球交互 */
  private async initTerrainNonBlocking(): Promise<void> {
    const probe = await probePublicDemAvailability();
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    if (!probe.available) {
      this.terrainAvailable = false;
      this.emitInteractionState();
      return;
    }
    const mounted = ensureTerrainLayersMounted(
      this.map,
      this.showTerrainLayer,
      MAP_LAYER_IDS.clouds
    );
    this.terrainAvailable = mounted;
    if (mounted) {
      this.syncTerrainToMap();
    }
    this.emitInteractionState();
  }

  private syncTerrainToMap(): void {
    if (this.destroyed || !this.map || !this.styleLoaded || !this.terrainAvailable) {
      return;
    }
    syncTerrainState(this.map, {
      available: this.terrainAvailable,
      enabled:
        this.showTerrainLayer && !this.isCoverMode && this.projection === 'globe',
      zoom: this.map.getZoom(),
    });
  }

  private readonly handleMapMoveStart = (): void => {
    if (this.destroyed) {
      return;
    }
    this.containerEl.classList.add('tja-is-dragging');
  };

  private readonly handleMapMove = (): void => {
    if (this.destroyed) {
      return;
    }
    this.emitCameraTelemetry();
    this.hemisphereDepth.scheduleUpdate();
  };

  private readonly handleMapMoveEnd = (): void => {
    if (this.destroyed) {
      return;
    }
    this.containerEl.classList.remove('tja-is-dragging');
    this.hemisphereDepth.updateNow();
    this.scheduleCollisionLayout();
  };

  private readonly handleMapZoomEnd = (): void => {
    if (this.destroyed) {
      return;
    }
    this.syncMarkersToMap(false);
    this.syncTerrainToMap();
    this.hemisphereDepth.scheduleUpdate();
    this.scheduleCollisionLayout();
    this.emitInteractionState();
  };

  private readonly handlePointerDown = (event: MapMouseEvent): void => {
    this.pointerDownPos = { x: event.point.x, y: event.point.y };
    this.handleUserInteraction();
  };

  private readonly handleMapClick = (event: MapMouseEvent): void => {
    if (this.destroyed) {
      return;
    }
    if (this.isCoverMode) {
      // 仅在点击而非拖拽旋转地球时，平滑飞入该坐标进入档案馆
      const start = this.pointerDownPos;
      this.pointerDownPos = null;
      if (start) {
        const dist = Math.hypot(event.point.x - start.x, event.point.y - start.y);
        if (dist > 6) {
          return;
        }
      }
      this.callbacks.onCoverGlobeClick?.([event.lngLat.lng, event.lngLat.lat]);
      return;
    }

    if (this.selectedLocationId === null) {
      return;
    }
    this.selectedLocationId = null;
    this.markerManager.syncSelection(null);
    this.hemisphereDepth.updateNow();
    this.scheduleCollisionLayout();
    this.callbacks.onLocationSelect?.(null);
    this.emitInteractionState();
  };

  /** 在档案馆最小缩放继续向外滚动两档时，平滑回退至封面态 */
  private readonly handleContainerWheel = (event: WheelEvent): void => {
    if (
      this.destroyed ||
      !this.map ||
      this.isCoverMode ||
      this.projection !== 'globe' ||
      this.selectedLocationId !== null
    ) {
      return;
    }
    if (event.deltaY <= 0) {
      this.minZoomOutWheelHits = 0;
      return;
    }
    const atMinZoom = this.map.getZoom() <= MAP_ZOOM_LIMITS.minZoom + 0.08;
    if (!atMinZoom) {
      this.minZoomOutWheelHits = 0;
      return;
    }
    const now = performance.now();
    if (now - this.lastMinZoomWheelAt > 1400) {
      this.minZoomOutWheelHits = 0;
    }
    this.lastMinZoomWheelAt = now;
    this.minZoomOutWheelHits += 1;
    if (this.minZoomOutWheelHits >= 2) {
      this.minZoomOutWheelHits = 0;
      this.callbacks.onRequestReturnToCover?.();
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (this.destroyed) {
      return;
    }
    if (document.hidden) {
      this.stopAutoRotateLoop();
    } else {
      this.syncAutoRotateLoop();
    }
  };

  private handleMarkerLocationClick(location: LocationMapCard): void {
    if (this.destroyed || !this.map) {
      return;
    }
    if (this.isAutoRotateEnabled) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
    }
    this.selectedLocationId = location.id;
    this.markerManager.syncSelection(location.id);
    this.hemisphereDepth.updateNow();
    this.scheduleCollisionLayout();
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
        pitch: this.projection === 'globe' ? 32 : 0,
        bearing: this.projection === 'globe' ? this.map.getBearing() : 0,
      },
      680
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
        pitch: this.projection === 'globe' ? 30 : 0,
        bearing: this.projection === 'globe' ? this.map.getBearing() : 0,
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
      this.showRouteLayer && !this.isCoverMode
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
      this.scheduleCollisionLayout();
    }
  }

  private scheduleCollisionLayout(): void {
    if (this.destroyed || this.collisionRafId !== null) {
      return;
    }
    this.collisionRafId = window.requestAnimationFrame(() => {
      this.collisionRafId = null;
      this.updateCollisionLayoutNow();
    });
  }

  private updateCollisionLayoutNow(): void {
    if (this.destroyed || !this.map || this.isCoverMode) {
      return;
    }
    const tracked = this.markerManager.getTrackedItems();
    if (tracked.length === 0) {
      return;
    }

    const containerRect = this.containerEl.getBoundingClientRect();
    const candidates: ProjectedMarkerCandidate[] = [];
    for (let i = 0; i < tracked.length; i += 1) {
      const item = tracked[i];
      const pt = this.map.project(item.lnglat);
      candidates.push({
        id: item.id,
        x: pt.x,
        y: pt.y,
        isFarside: item.inner.classList.contains('tja-is-farside'),
        isSelected: Boolean(
          item.locationId && item.locationId === this.selectedLocationId
        ),
      });
    }

    const adjustments = computeMarkerCollisionLayout(candidates, this.obstacleRects, {
      zoom: this.map.getZoom(),
      showPhotos: this.showPhotos,
      viewportOffset: { left: containerRect.left, top: containerRect.top },
    });
    this.markerManager.applyCollisionLayout(adjustments);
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
    // 非关键增强源（DEM / 云层）偶发错误静默降级，不弹告警也不阻断主图
    if (
      errorWithSource.sourceId === TERRAIN_SOURCE_ID ||
      errorWithSource.sourceId === HILLSHADE_SOURCE_ID ||
      errorWithSource.sourceId === MAP_SOURCE_IDS.clouds
    ) {
      return;
    }

    const errorName =
      event.error instanceof Error ? event.error.name.toLowerCase() : '';
    const message = event.error?.message ?? '地图资源加载异常';
    const lowerMessage = message.toLowerCase();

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
    // 封面态拖拽后允许继续自由操控，不强行卡住用户
    if (!this.isCoverMode) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
      this.emitInteractionState();
    } else {
      this.stopAutoRotateLoop();
    }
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
    this.callbacks.onStatusChange?.('error', 'WebGL 图形上下文已丢失，已切换至档案目录模式。');
  };

  private readonly handleContextRestored = (): void => {
    if (this.destroyed || !this.map) {
      return;
    }
    this.map.resize();
    this.callbacks.onStatusChange?.('ready');
    this.syncAutoRotateLoop();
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
        if (this.isCoverMode && !this.isCameraAnimating) {
          const pose = computeCoverCameraPose(
            this.containerEl.clientHeight || window.innerHeight,
            window.innerWidth <= 768,
            [this.map.getCenter().lng, this.map.getCenter().lat]
          );
          this.map.setPadding(pose.padding);
        }
        this.scheduleCollisionLayout();
      }
    });
  }

  /** 根据当前投影安全启用或禁用拖拽旋转与双指俯仰手势（2D 平面严格保持正北俯视） */
  private syncDragRotateCapability(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    if (this.projection === 'globe') {
      this.map.dragRotate.enable();
      this.map.touchPitch.enable();
    } else {
      this.map.dragRotate.disable();
      this.map.touchPitch.disable();
    }
  }

  private applyProjectionToMap(): void {
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    this.map.setProjection({ type: this.projection });
    if (this.projection === 'globe') {
      this.map.setSky(GLOBE_SKY_SPEC);
      this.map.setLight(GLOBE_LIGHT_SPEC);
    }
    this.syncDragRotateCapability();
  }

  private applyHybridVisibilityToMap(): void {
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    const visibility =
      this.showHybridLayer && !this.isCoverMode ? 'visible' : 'none';
    if (this.map.getLayer(MAP_LAYER_IDS.roads)) {
      this.map.setLayoutProperty(MAP_LAYER_IDS.roads, 'visibility', visibility);
    }
    if (this.map.getLayer(MAP_LAYER_IDS.labels)) {
      this.map.setLayoutProperty(MAP_LAYER_IDS.labels, 'visibility', visibility);
    }
  }

  private applyCloudsVisibilityToMap(): void {
    if (this.destroyed || !this.map || !this.styleLoaded) {
      return;
    }
    if (this.map.getLayer(MAP_LAYER_IDS.clouds)) {
      // 对齐 v3_2_2.html：封面态默认展现写实三尺度气候带云层，探索态默认关闭以保持高清卫星底图流畅清晰，同时尊重用户在工具栏的手动开关
      const visible = this.isCoverMode
        ? this.showCloudsLayer
        : (this.cloudsUserOverrideInExplore ?? false);
      this.map.setLayoutProperty(
        MAP_LAYER_IDS.clouds,
        'visibility',
        visible ? 'visible' : 'none'
      );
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
    this.syncTerrainToMap();
    this.scheduleCollisionLayout();
    this.syncAutoRotateLoop();
  };

  private runCameraTransition(cameraOptions: JumpToOptions, duration: number): void {
    if (this.destroyed || !this.map) {
      return;
    }

    this.cameraFlightSeq += 1;
    const seq = this.cameraFlightSeq;
    this.clearCameraAnimationListener();
    this.stopAutoRotateLoop();
    this.map.stop();

    if (this.reducedMotion) {
      this.isCameraAnimating = false;
      this.map.jumpTo(cameraOptions);
      this.syncTerrainToMap();
      this.scheduleCollisionLayout();
      return;
    }

    this.isCameraAnimating = true;
    this.map.easeTo({
      ...cameraOptions,
      duration,
      easing: (t) => 1 - Math.pow(1 - t, 3),
      essential: true,
    });

    if (this.map.isEasing()) {
      this.hasCameraMoveEndListener = true;
      this.map.on('moveend', this.handleCameraMoveEnd);
    } else if (seq === this.cameraFlightSeq) {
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
      this.introActive ||
      document.hidden ||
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
        this.introActive ||
        document.hidden ||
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
      const zoom = this.map.getZoom();

      if (zoom < AUTO_ROTATE_MAX_ZOOM) {
        // 封面态大 zoom（3.55）与远景探索态均平滑慢旋
        const degPerSec = this.isCoverMode
          ? 2.2
          : zoom < 2.6
            ? 3.4
            : 1.7;
        const center = this.map.getCenter();
        const nextLng = ((center.lng + dt * degPerSec + 180) % 360) - 180;
        this.map.jumpTo({ center: [nextLng, center.lat] });
      }

      this.spinRafId = window.requestAnimationFrame(step);
    };

    this.spinRafId = window.requestAnimationFrame(step);
  }

  /** 切换封面态与档案馆探索态（共享同一 MapLibre 实例，绝不重建） */
  setCoverMode(isCover: boolean): void {
    if (this.destroyed || !this.map || this.isCoverMode === isCover) {
      return;
    }
    this.isCoverMode = isCover;
    this.minZoomOutWheelHits = 0;
    if (isCover) {
      this.map.scrollZoom.disable();
      this.map.doubleClickZoom.disable();
    } else {
      this.map.scrollZoom.enable();
      this.map.doubleClickZoom.enable();
    }
    this.applyHybridVisibilityToMap();
    this.applyCloudsVisibilityToMap();
    this.syncRoutesToMap();
    this.syncTerrainToMap();
    this.scheduleCollisionLayout();
  }

  /** 控制开场加载幕布状态：退场完成后平滑启动地球自转 */
  setIntroActive(active: boolean): void {
    if (this.destroyed || this.introActive === active) {
      return;
    }
    this.introActive = active;
    if (active) {
      this.stopAutoRotateLoop();
    } else {
      this.syncAutoRotateLoop();
    }
  }

  /** 从封面平滑飞入档案馆探索态：同时将封面 padding 归零恢复标准探索构图 */
  enterArchiveFromCover(targetLngLat?: [number, number] | null): void {
    if (this.destroyed || !this.map) {
      return;
    }
    this.setCoverMode(false);
    const cur = this.map.getCenter();
    const center: [number, number] = targetLngLat ?? [cur.lng, cur.lat];
    const targetZoom = targetLngLat ? 4.2 : GLOBAL_RESET_VIEW.zoom;
    this.runCameraTransition(
      {
        center,
        zoom: targetZoom,
        pitch: this.projection === 'globe' ? DEFAULT_GLOBE_VIEW.pitch : 0,
        bearing: this.projection === 'globe' ? DEFAULT_GLOBE_VIEW.bearing : 0,
        padding: ZERO_CAMERA_PADDING,
      },
      1080
    );
  }

  /** 平滑返回地球封面态：严格复用同一套 computeCoverCameraPose，确保返回封面与首屏完全一致 */
  returnToCoverView(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    this.selectedLocationId = null;
    this.markerManager.syncSelection(null);
    if (this.projection !== 'globe') {
      this.projection = 'globe';
      this.applyProjectionToMap();
    }
    this.setCoverMode(true);
    const cur = this.map.getCenter();
    this.isAutoRotateEnabled = !this.reducedMotion;
    const pose = computeCoverCameraPose(
      this.containerEl.clientHeight || window.innerHeight,
      window.innerWidth <= 768,
      [cur.lng, COVER_GLOBE_VIEW.center[1]]
    );
    this.runCameraTransition(pose, 980);
    this.emitInteractionState();
  }

  /** 将屏幕坐标投影为经纬度（供桌面端封面实时坐标瞄准镜使用） */
  projectScreenToLngLat(x: number, y: number): [number, number] | null {
    if (this.destroyed || !this.map) {
      return null;
    }
    try {
      const rect = this.containerEl.getBoundingClientRect();
      const lngLat = this.map.unproject([x - rect.left, y - rect.top]);
      if (!Number.isFinite(lngLat.lng) || !Number.isFinite(lngLat.lat)) {
        return null;
      }
      if (Math.abs(lngLat.lat) > 88) {
        return null;
      }
      return [lngLat.lng, lngLat.lat];
    } catch {
      return null;
    }
  }

  /** 更新页面活动 UI 避让矩形（左全高菜单、右正常/放大信息窗、左下 HUD） */
  setObstacleRects(rects: readonly ScreenObstacleRect[]): void {
    if (this.destroyed) {
      return;
    }
    this.obstacleRects = rects.slice();
    this.scheduleCollisionLayout();
  }

  setProjection(nextProjection: MapProjectionType): void {
    if (this.destroyed || this.projection === nextProjection) {
      return;
    }

    if (nextProjection === 'mercator') {
      // 3D -> 2D：记录当前 3D 斜视角与自转偏好，关闭自转与地形，丝滑回正至正北俯视
      if (this.map) {
        const curPitch = this.map.getPitch();
        this.savedGlobePitch = curPitch > 4 ? curPitch : DEFAULT_GLOBE_VIEW.pitch;
        this.savedGlobeBearing = this.map.getBearing();
      }
      this.savedGlobeAutoRotate = this.isAutoRotateEnabled;
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();

      this.projection = 'mercator';
      this.applyProjectionToMap();
      this.syncTerrainToMap();
      this.hemisphereDepth.updateNow();
      this.emitInteractionState();
      this.runCameraTransition({ pitch: 0, bearing: 0 }, 560);
      return;
    }

    // 2D -> 3D：恢复 3D 球面、原生大气、拖拽倾斜及原有斜视角，动画结束后平滑恢复自转
    this.projection = 'globe';
    this.applyProjectionToMap();
    this.syncTerrainToMap();
    if (!this.reducedMotion && this.savedGlobeAutoRotate && !this.selectedLocationId) {
      this.isAutoRotateEnabled = true;
    }
    this.hemisphereDepth.updateNow();
    this.emitInteractionState();
    this.runCameraTransition(
      {
        pitch: this.savedGlobePitch,
        bearing: this.savedGlobeBearing,
      },
      580
    );
  }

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

    this.isCoverMode = false;
    this.map.scrollZoom.enable();
    this.map.doubleClickZoom.enable();

    this.projection = snapshot.isGlobe ? 'globe' : 'mercator';
    this.showPhotos = snapshot.activeMapLayers.showPhotos;
    this.showHybridLayer = snapshot.activeMapLayers.showHybrid;
    this.showRouteLayer = snapshot.activeMapLayers.showRoute;
    this.showCloudsLayer = snapshot.activeMapLayers.showClouds ?? true;
    this.showTerrainLayer = snapshot.activeMapLayers.showTerrain ?? true;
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
      pitch: this.projection === 'globe' ? snapshot.pitch : 0,
      bearing: this.projection === 'globe' ? snapshot.bearing : 0,
      padding: ZERO_CAMERA_PADDING,
    });
    this.applyHybridVisibilityToMap();
    this.applyCloudsVisibilityToMap();
    this.syncTerrainToMap();
    this.syncRoutesToMap();
    this.syncMarkersToMap(true);
    this.hemisphereDepth.updateNow();
    this.scheduleCollisionLayout();
    this.syncAutoRotateLoop();
    this.emitInteractionState();
  }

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

  focusLocationById(
    locationId: string,
    options?: { revealPulse?: boolean }
  ): boolean {
    if (this.destroyed || !this.map) {
      return false;
    }
    const target = this.currentLocations.find((loc) => loc.id === locationId);
    if (!target) {
      return false;
    }
    this.handleMarkerLocationClick(target);
    if (options?.revealPulse) {
      this.markerManager.pulseReveal(locationId);
    }
    return true;
  }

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
      maxSpan > 60 ? 2.4 : maxSpan > 20 ? 3.3 : maxSpan > 6 ? 4.8 : 6.0;

    this.runCameraTransition(
      {
        center: [centerLng, centerLat],
        zoom: targetZoom,
        pitch: this.projection === 'globe' ? (maxSpan > 20 ? 26 : 34) : 0,
        bearing: this.projection === 'globe' ? DEFAULT_GLOBE_VIEW.bearing : 0,
        padding: ZERO_CAMERA_PADDING,
      },
      720
    );
  }

  setPhotosVisible(visible: boolean): void {
    if (this.destroyed || this.showPhotos === visible) {
      return;
    }
    this.showPhotos = visible;
    this.syncMarkersToMap(true);
    this.emitInteractionState();
  }

  setHybridLayerVisible(visible: boolean): void {
    if (this.destroyed || this.showHybridLayer === visible) {
      return;
    }
    this.showHybridLayer = visible;
    this.applyHybridVisibilityToMap();
    this.emitInteractionState();
  }

  setRouteVisible(visible: boolean): void {
    if (this.destroyed || this.showRouteLayer === visible) {
      return;
    }
    this.showRouteLayer = visible;
    this.syncRoutesToMap();
    this.emitInteractionState();
  }

  setCloudsVisible(visible: boolean): void {
    if (this.destroyed) {
      return;
    }
    if (!this.isCoverMode) {
      this.cloudsUserOverrideInExplore = visible;
    }
    if (this.showCloudsLayer === visible && this.isCoverMode) {
      return;
    }
    this.showCloudsLayer = visible;
    this.applyCloudsVisibilityToMap();
    this.emitInteractionState();
  }

  setTerrainVisible(visible: boolean): void {
    if (this.destroyed || this.showTerrainLayer === visible) {
      return;
    }
    this.showTerrainLayer = visible;
    this.syncTerrainToMap();
    this.emitInteractionState();
  }

  selectLocation(locationId: string | null): void {
    if (this.destroyed || this.selectedLocationId === locationId) {
      return;
    }
    this.selectedLocationId = locationId;
    this.markerManager.syncSelection(locationId);
    this.hemisphereDepth.updateNow();
    this.scheduleCollisionLayout();
    const matched = locationId
      ? (this.currentLocations.find((loc) => loc.id === locationId) ?? null)
      : null;
    this.callbacks.onLocationSelect?.(matched);
    this.emitInteractionState();
  }

  prewarmAt(lng: number, lat: number): void {
    if (this.destroyed) {
      return;
    }
    void this.prewarmController.prewarmAt(lng, lat);
  }

  cancelPrewarm(): void {
    this.prewarmController.cancel();
  }

  /** 立即打断当前相机飞行与自转，立刻响应放大操作 */
  zoomIn(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    this.map.stop();
    this.isCameraAnimating = false;
    const currentZoom = this.map.getZoom();
    const targetZoom = Math.min(currentZoom + 1, MAP_ZOOM_LIMITS.maxZoom);
    if (Math.abs(targetZoom - currentZoom) <= CAMERA_ZOOM_EPSILON) {
      return;
    }
    this.runCameraTransition({ zoom: targetZoom }, 320);
  }

  /** 立即打断当前相机飞行与自转，立刻响应缩小操作 */
  zoomOut(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    this.map.stop();
    this.isCameraAnimating = false;
    const currentZoom = this.map.getZoom();
    const targetZoom = Math.max(currentZoom - 1, MAP_ZOOM_LIMITS.minZoom);
    if (Math.abs(targetZoom - currentZoom) <= CAMERA_ZOOM_EPSILON) {
      return;
    }
    this.runCameraTransition({ zoom: targetZoom }, 320);
  }

  /**
   * 视角复位：严格保持用户当前经纬度中心，平滑拉远至全球观察视角 zoom: 2.55（保留立体斜角），
   * 绝不把用户强行送回固定国家或写死坐标。
   */
  resetGlobeView(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const center = this.map.getCenter();
    const targetPitch = this.projection === 'globe' ? GLOBAL_RESET_VIEW.pitch : 0;
    const targetBearing = this.projection === 'globe' ? GLOBAL_RESET_VIEW.bearing : 0;
    const zoomDiff = Math.abs(this.map.getZoom() - GLOBAL_RESET_VIEW.zoom);
    const pitchDiff = Math.abs(this.map.getPitch() - targetPitch);
    const bearingDiff = Math.abs(
      (((this.map.getBearing() - targetBearing + 540) % 360) - 180)
    );

    if (
      zoomDiff <= CAMERA_ZOOM_EPSILON &&
      pitchDiff <= CAMERA_ANGLE_EPSILON &&
      bearingDiff <= CAMERA_ANGLE_EPSILON &&
      !this.isCameraAnimating &&
      !this.map.isEasing()
    ) {
      return;
    }

    this.runCameraTransition(
      {
        center: [center.lng, center.lat],
        zoom: GLOBAL_RESET_VIEW.zoom,
        pitch: targetPitch,
        bearing: targetBearing,
        padding: ZERO_CAMERA_PADDING,
      },
      760
    );
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.isCameraAnimating = false;

    this.baseWarmAbortController?.abort();
    this.baseWarmAbortController = null;
    if (this.preloadIdleTimerId !== null) {
      clearTimeout(this.preloadIdleTimerId);
      this.preloadIdleTimerId = null;
    }
    this.prewarmController.destroy();
    this.hemisphereDepth.destroy();
    this.markerManager.destroy();
    this.clearCameraAnimationListener();
    this.stopAutoRotateLoop();

    if (this.resizeRafId !== null) {
      window.cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    if (this.collisionRafId !== null) {
      window.cancelAnimationFrame(this.collisionRafId);
      this.collisionRafId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.containerEl.removeEventListener('wheel', this.handleContainerWheel);

    if (this.reducedMotionQuery) {
      this.reducedMotionQuery.removeEventListener(
        'change',
        this.handleReducedMotionChange
      );
      this.reducedMotionQuery = null;
    }

    if (this.canvasEl) {
      this.canvasEl.removeEventListener('webglcontextlost', this.handleContextLost, false);
      this.canvasEl.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
      this.canvasEl = null;
    }

    if (this.map) {
      this.map.off('style.load', this.handleStyleLoad);
      this.map.off('load', this.handleMapLoad);
      this.map.off('error', this.handleMapError);
      this.map.off('movestart', this.handleMapMoveStart);
      this.map.off('move', this.handleMapMove);
      this.map.off('moveend', this.handleMapMoveEnd);
      this.map.off('zoomend', this.handleMapZoomEnd);
      this.map.off('click', this.handleMapClick);
      this.map.off('dragstart', this.handleUserInteraction);
      this.map.off('mousedown', this.handlePointerDown);
      this.map.off('touchstart', this.handleUserInteraction);
      this.map.off('wheel', this.handleUserInteraction);
      this.map.remove();
      this.map = null;
    }

    if (this.protocolAcquired) {
      releaseInstantSatProtocol();
      this.protocolAcquired = false;
    }
    if (this.cloudsProtocolAcquired) {
      releaseCloudsProtocol();
      this.cloudsProtocolAcquired = false;
    }
  }
}
