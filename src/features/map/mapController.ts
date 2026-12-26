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
  CoverReadinessTerminalReason,
  MapCameraTelemetry,
  MapCameraView,
  MapInteractionState,
  MapLifecycleStatus,
  MapPreloadProgress,
  MapProjectionType,
  MapRegionNavigationState,
  MapTileErrorInfo,
  ScreenObstacleRect,
} from '../../types/map';
import {
  isValidMapBrowsingSnapshot,
  type MapBrowsingSnapshot,
} from '../../types/snapshot';
import {
  acquireCloudsProtocol,
  generateOrGetCloudTile,
  getCloudProtocolStats,
  isCloudTileCached,
  releaseCloudsProtocol,
} from './cloudsProtocol';
import type { ClusterMarkerItem } from './clusterEngine';
import {
  AttemptEpochTracker,
  CoverReadinessCoordinator,
  TaskDemandRegistry,
  type CanonicalTileId,
  type CoverReadinessSnapshot,
  type DemandSessionId,
  type ResourceKey,
  type SourceDataEventLike,
  type SourceErrorEventLike,
} from './coverReadiness';
import {
  detectIsSlowNetwork,
  GlobePreloadScheduler,
} from './globePreloadScheduler';
import {
  getGlobalMapPrewarmStats,
  prewarmMapLibreWorkerForMapEntry,
} from './globalMapPrewarm';
import {
  getCachedChinaBoundaries,
  getCachedWorldBoundaries,
  loadChinaProvinceBoundaries,
  loadWorldCountryBoundaries,
  type CompactBoundaryDataset,
} from './geoBoundaries';
import {
  computeHemisphereDepthScale,
  HemisphereDepthController,
} from './hemisphereDepth';
import {
  acquireInstantSatProtocol,
  fetchInstantSatTile,
  formatTileKey,
  getInstantSatCacheStats,
  isInstantSatTileCached,
  releaseInstantSatProtocol,
  setInstantSatProtectedKeys,
  shouldRetainInstantSatSessionCache,
  type TileCoord,
} from './instantSatProtocol';
import {
  computeMarkerCollisionLayout,
  type ProjectedMarkerCandidate,
} from './markerCollision';
import { MarkerManager } from './markerManager';
import {
  buildAdministrativeHierarchy,
  CHINA_GROUP_ID,
  computeRegionCameraTarget,
  type AdministrativeHierarchyIndex,
  type GeoAttributionConflict,
  type RegionGroupNode,
} from './regionHierarchy';
import {
  AUTO_ZOOM_STABLE_DELAY_MS,
  buildNavStateForGroup,
  buildScopedRenderItemsForNavState,
  buildUiRegionNavigationState,
  computeAutoZoomThresholds,
  createWorldNavState,
  evaluateAutoEnterTarget,
  evaluateAutoExitSteps,
  getParentNavState,
  isSameNavState,
  reconcileNavStateWithIndex,
  resolveTargetNavStateForLocation,
  type CameraStackEntry,
  type RegionCameraSnapshot,
  type RegionNavState,
} from './regionNavigation';
import { syncRouteLayer } from './routeLayer';
import {
  computeCoverCameraPose,
  COVER_GLOBE_VIEW,
  createGlobeStyle,
  DEFAULT_GLOBE_VIEW,
  GLOBAL_RESET_VIEW,
  MOBILE_GLOBAL_RESET_ZOOM,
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
import {
  buildInterleavedCoverPreloadPlan,
  collectDirectionalLookaheadTiles,
  collectGlobalLowZoomTiles,
  collectPrewarmTiles,
  TilePrewarmController,
} from './tilePrewarm';

/** 自适应全局并行图片请求上限（避免 32 过高并发造成服务器拥塞与排队抖动） */
function computeMaxParallelImageRequests(): number {
  if (detectIsSlowNetwork()) return 10;
  if (typeof window !== 'undefined' && window.innerWidth <= 768) return 16;
  return 24;
}
/** 像素比封顶（对齐 v3_2_2.html 1.75，高分屏下大幅减轻 GPU 填充率并杜绝卡顿） */
const MAX_PIXEL_RATIO_DESKTOP = 1.75;
const MAX_PIXEL_RATIO_MOBILE = 1.5;
/** 地球慢速自转角速度（度/秒）按远近缩放分级调整 */
const AUTO_ROTATE_MAX_ZOOM = 4.5;
const AUTO_ROTATE_RESUME_DELAY_MS = 1100;
const AUTO_ROTATE_RESUME_RETRY_MS = 180;
/** WORLD 态自转期间刷新面板遮挡（panelOcclusion）的节流间隔（零位移、零跳动） */
const AUTO_ROTATE_OCCLUSION_REFRESH_MS = 250;
const CAMERA_ZOOM_EPSILON = 1e-4;
const CAMERA_ANGLE_EPSILON = 1e-3;
/** 封面就绪协调器硬超时（与 IntroPreloader HARD_TIMEOUT_MS = 5800 保持一致） */
const COVER_READINESS_HARD_TIMEOUT_MS = 5800;

let parallelRequestsConfigured = false;

export interface MapControllerCallbacks {
  onStatusChange?: (status: MapLifecycleStatus, message?: string) => void;
  onTileError?: (info: MapTileErrorInfo) => void;
  onInteractionStateChange?: (state: MapInteractionState) => void;
  onLocationSelect?: (location: LocationMapCard | null) => void;
  onClusterSelect?: (cluster: ClusterMarkerItem) => void;
  onRegionStateChange?: (state: MapRegionNavigationState) => void;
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
  private autoRotateResumeTimerId: number | null = null;
  private autoRotateResumeAt = 0;
  private lastSpinTimestamp = 0;
  private isCameraAnimating = false;
  private isProgrammaticSpinJump = false;
  private cameraFlightSeq = 0;
  private hasCameraMoveEndListener = false;
  private canvasEl: HTMLCanvasElement | null = null;
  private reducedMotionQuery: MediaQueryList | null = null;
  private readonly prewarmController = new TilePrewarmController();
  private readonly preloadScheduler: GlobePreloadScheduler;
  private readonly demandRegistry = new TaskDemandRegistry();
  private readonly attemptEpochTracker = new AttemptEpochTracker();
  private readonly coverReadinessCoordinator: CoverReadinessCoordinator;
  private coverDemandSessionId: DemandSessionId | null = null;
  private explorationDemandSessionId: DemandSessionId | null = null;
  private backgroundDemandSessionId: DemandSessionId | null = null;
  private coverReadinessDeadlineTimerId: ReturnType<typeof setTimeout> | null = null;
  private coverDetailZ4Tiles: TileCoord[] = [];
  private coverBackHemisphereZ2Tiles: TileCoord[] = [];
  private readonly markerManager: MarkerManager;
  private readonly hemisphereDepth: HemisphereDepthController;
  private readonly bootAtMs =
    typeof performance !== 'undefined' ? performance.now() : Date.now();
  private mapInitMs: number | null = null;
  private styleLoadedMs: number | null = null;
  private coverReadyMs: number | null = null;
  private cachedSatTilesAtCoverReady: number | null = null;
  private cachedSatBytesAtCoverReady: number | null = null;
  private firstExploreMs: number | null = null;
  private contextLostCount = 0;
  private terrainInitStarted = false;
  private pendingLowPriorityImages: string[] = [];
  private lastMoveCenter: [number, number] | null = null;
  private diagTimerId: ReturnType<typeof setInterval> | null = null;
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
  private showTerrainLayer = false;
  private baseWarmAbortController: AbortController | null = null;
  private terrainAvailable = false;
  private cloudsAvailable = false;
  private selectedLocationId: string | null = null;
  private currentLocations: LocationMapCard[] = [];
  private currentTrips: TripWithStops[] = [];
  private currentSelectedTripId: string | null = null;
  private hierarchyIndex: AdministrativeHierarchyIndex =
    buildAdministrativeHierarchy(
      [],
      getCachedWorldBoundaries(),
      getCachedChinaBoundaries()
    );
  private regionNavState: RegionNavState = createWorldNavState();
  private readonly regionCameraStack: CameraStackEntry[] = [];
  private worldBoundaries: CompactBoundaryDataset | null = getCachedWorldBoundaries();
  private chinaBoundaries: CompactBoundaryDataset | null = getCachedChinaBoundaries();
  private boundariesLoadingStarted = false;
  private autoZoomTimerId: ReturnType<typeof setTimeout> | null = null;
  private isProgrammaticRegionTransition = false;
  private lastCameraZoomForAutoNav: number | null = null;
  private suppressAutoNavUntilMs = 0;
  private pendingSnapshot: MapBrowsingSnapshot | null = null;
  private obstacleRects: ScreenObstacleRect[] = [];
  private readonly previousOffsets = new Map<string, { x: number; y: number }>();
  private readonly previousHiddenIds = new Set<string>();
  private isUserMovingCamera = false;
  private lastAutoRotateOcclusionAt = 0;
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
      this.showTerrainLayer = validInitialSnapshot.activeMapLayers.showTerrain ?? false;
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

    this.hemisphereDepth = new HemisphereDepthController(
      () => ({
        items: this.markerManager.getTrackedItems(),
        center: this.map
          ? [this.map.getCenter().lng, this.map.getCenter().lat]
          : null,
        isGlobe: this.projection === 'globe',
        selectedLocationId: this.selectedLocationId,
        // 仅在未进入内部浏览的全球 3D 地球态启用：刚被地球弧面遮挡一点即平滑变为半透明（不直接消失）
        earlyHorizonTranslucent:
          this.projection === 'globe' &&
          !this.isCoverMode &&
          this.regionNavState.mode === 'WORLD',
      }),
      {
        onFarsideFlip: () => this.scheduleCollisionLayout(),
      }
    );

    if (!parallelRequestsConfigured) {
      setMaxParallelImageRequests(computeMaxParallelImageRequests());
      parallelRequestsConfigured = true;
    }

    this.preloadScheduler = new GlobePreloadScheduler({
      onStatsChange: () => {
        this.publishRuntimeDiag();
      },
    });
    this.coverReadinessCoordinator = new CoverReadinessCoordinator({
      satelliteSourceId: MAP_SOURCE_IDS.satellite,
      isBasePinTileCached: (coord) => isInstantSatTileCached(coord),
      isPreloadedTileCached: (coord) => isInstantSatTileCached(coord),
      onTerminal: (reason, snapshot) => {
        this.handleCoverReadinessTerminal(reason, snapshot);
      },
    });
    this.preloadScheduler.transitionTo(
      this.isCoverMode ? 'COVER_LOADING' : 'EXPLORATION_PREPARING'
    );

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
        : {
            ...DEFAULT_GLOBE_VIEW,
            zoom: isCompactViewport
              ? MOBILE_GLOBAL_RESET_ZOOM
              : DEFAULT_GLOBE_VIEW.zoom,
          };

    // 幂等兜底：若用户未等空闲预热就直接进入地图，也在实例创建前把共享 Worker 钉在会话级；
    // 不等待 Worker ready、不改变 MapLibre 正常创建流程。
    prewarmMapLibreWorkerForMapEntry();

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
        // 移动端控制 GPU 纹理缓存上限为 384，避免手机 Safari / WebView 显存压力丢弃瓦片出现黑块
        maxTileCacheSize: isCompactViewport ? 384 : 1024,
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
    map.on('sourcedataloading', this.handleMapSourceDataLoading);
    map.on('sourcedata', this.handleMapSourceData);
    map.on('sourcedataabort', this.handleMapSourceDataAbort);
    map.on('error', this.handleMapError);
    map.on('movestart', this.handleMapMoveStart);
    map.on('move', this.handleMapMove);
    map.on('moveend', this.handleMapMoveEnd);
    map.on('zoomstart', this.handleMapZoomStart);
    map.on('zoomend', this.handleMapZoomEnd);
    map.on('click', this.handleMapClick);
    map.on('dragstart', this.handleUserInteraction);
    map.on('mousedown', this.handlePointerDown);
    map.on('touchstart', this.handleUserInteraction);
    map.on('dragend', this.handleUserInteractionEnd);
    map.on('mouseup', this.handleUserInteractionEnd);
    map.on('touchend', this.handleUserInteractionEnd);
    map.on('wheel', this.handleWheelInteraction);

    this.canvasEl.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvasEl.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    // 封面态捕获阶段拦截器：仅当光标/触摸点真正位于地球模型表面上才允许拖动与点击飞入
    this.containerEl.addEventListener('pointerdown', this.handleCoverSurfaceGuard, { capture: true });
    this.containerEl.addEventListener('mousedown', this.handleCoverSurfaceGuard, { capture: true });
    this.containerEl.addEventListener('touchstart', this.handleCoverSurfaceGuard, { capture: true, passive: false });
    this.containerEl.addEventListener('click', this.handleCoverSurfaceGuard, { capture: true });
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
    this.mapInitMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
        this.bootAtMs
    );
    this.publishRuntimeDiag();
    // 定期同步轻量实时诊断快照（零模拟数据）
    this.diagTimerId = setInterval(() => {
      this.publishRuntimeDiag();
    }, 1000);
  }

  /** 在现有 window.__GLOBE_RUNTIME_DIAG__ 约定上扩展真实运行时指标 */
  private publishRuntimeDiag(): void {
    if (typeof window === 'undefined' || this.destroyed) {
      return;
    }
    const satStats = getInstantSatCacheStats();
    const cloudStats = getCloudProtocolStats();
    const schedStats = this.preloadScheduler.getStats();
    const totalSatLookups = satStats.cacheHits + satStats.cacheMisses;
    const hitRate =
      totalSatLookups > 0
        ? Number(((satStats.cacheHits / totalSatLookups) * 100).toFixed(1))
        : 0;
    const w = window as Window & {
      __GLOBE_RUNTIME_DIAG__?: Record<string, unknown>;
    };
    w.__GLOBE_RUNTIME_DIAG__ = {
      ...(w.__GLOBE_RUNTIME_DIAG__ ?? {}),
      phase: schedStats.phase,
      timings: {
        mapInitMs: this.mapInitMs,
        styleLoadedMs: this.styleLoadedMs,
        coverReadyMs: this.coverReadyMs,
        cachedSatTilesAtCoverReady: this.cachedSatTilesAtCoverReady,
        cachedSatBytesAtCoverReady: this.cachedSatBytesAtCoverReady,
        firstExploreMs: this.firstExploreMs,
      },
      contextLostCount: this.contextLostCount,
      terrainAvailable: this.terrainAvailable,
      cloudsAvailable: this.cloudsAvailable,
      scheduler: schedStats,
      coverReadiness: this.coverReadinessCoordinator.getSnapshot(),
      demandSessionsActive: this.demandRegistry.getActiveSessionCount(),
      satellite: {
        ...satStats,
        cacheHitRatePct: hitRate,
      },
      clouds: cloudStats,
      globalPrewarm: getGlobalMapPrewarmStats(),
      regionNav: {
        mode: this.regionNavState.mode,
        stackDepth: this.regionCameraStack.length,
        worldBoundariesLoaded: Boolean(this.worldBoundaries),
        chinaBoundariesLoaded: Boolean(this.chinaBoundaries),
        chinaProvinceGroupCount: this.hierarchyIndex.chinaProvinceGroupIds.length,
        chinaDirectLocationCount: this.hierarchyIndex.chinaDirectLocationIds.length,
        geoConflictCount: this.hierarchyIndex.geoConflicts.length,
        geoConflicts: this.hierarchyIndex.geoConflicts,
      },
    };
  }

  /** 只读获取数据库归属与坐标多边形的冲突诊断列表 */
  getGeoConflicts(): readonly GeoAttributionConflict[] {
    return this.hierarchyIndex.geoConflicts;
  }

  /** 懒加载离线国家与省级边界（首屏非阻塞，完成后自动重算层级索引与冲突诊断） */
  private scheduleBoundaryPreload(): void {
    if (this.destroyed || this.boundariesLoadingStarted) {
      return;
    }
    if (this.worldBoundaries && this.chinaBoundaries) {
      return;
    }
    this.boundariesLoadingStarted = true;
    void Promise.all([
      loadWorldCountryBoundaries(),
      loadChinaProvinceBoundaries(),
    ]).then(([world, china]) => {
      if (this.destroyed) return;
      let changed = false;
      if (world && !this.worldBoundaries) {
        this.worldBoundaries = world;
        changed = true;
      }
      if (china && !this.chinaBoundaries) {
        this.chinaBoundaries = china;
        changed = true;
      }
      if (changed) {
        this.rebuildHierarchyAndReconcile();
        this.syncMarkersToMap(false);
        this.emitRegionState();
        this.publishRuntimeDiag();
      }
    });
  }

  private rebuildHierarchyAndReconcile(): void {
    this.hierarchyIndex = buildAdministrativeHierarchy(
      this.currentLocations,
      this.worldBoundaries,
      this.chinaBoundaries
    );
    const reconciled = reconcileNavStateWithIndex(
      this.regionNavState,
      this.hierarchyIndex
    );
    if (!isSameNavState(reconciled, this.regionNavState)) {
      this.regionNavState = reconciled;
      this.regionCameraStack.length = 0;
    }
    // 清理栈中已失效的来源状态，避免回退到不存在的分组
    for (let i = this.regionCameraStack.length - 1; i >= 0; i -= 1) {
      const entry = this.regionCameraStack[i];
      const validFrom = reconcileNavStateWithIndex(
        entry.fromState,
        this.hierarchyIndex
      );
      if (!isSameNavState(validFrom, entry.fromState)) {
        this.regionCameraStack.splice(i, 1);
      }
    }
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
    this.styleLoadedMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
        this.bootAtMs
    );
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
    this.coverReadinessCoordinator.setStyleLoaded(
      true,
      Boolean(this.map.getSource(MAP_SOURCE_IDS.satellite))
    );
    this.markReady();
    // 严格遵守默认关闭红线：仅在用户主动开启 3D 地形且处于探索态时才按 P4 探测并挂载 DEM
    if (!this.isCoverMode && this.showTerrainLayer) {
      this.scheduleDeferredTerrainInit();
    }
    // 启动 Phase 2 交错分级预加载管线与封面就绪协调器
    this.startStartupPreload();
    if (!this.isCoverMode) {
      this.scheduleBoundaryPreload();
    }
  };

  private readonly handleMapSourceDataLoading = (event: unknown): void => {
    if (this.destroyed) return;
    this.coverReadinessCoordinator.handleSourceDataLoading(event as SourceDataEventLike);
  };

  private readonly handleMapSourceData = (event: unknown): void => {
    if (this.destroyed) return;
    this.coverReadinessCoordinator.handleSourceData(event as SourceDataEventLike);
  };

  private readonly handleMapSourceDataAbort = (event: unknown): void => {
    if (this.destroyed) return;
    this.coverReadinessCoordinator.handleSourceDataAbort(event as SourceDataEventLike);
  };

  /** 仅取消已无任何活跃 DemandSession 持有的孤儿任务 */
  private cancelOrphanedDemandKeys(orphanKeys: ReadonlySet<ResourceKey>): void {
    if (orphanKeys.size === 0) return;
    this.preloadScheduler.cancelMatching(
      (task) => orphanKeys.has(task.resourceKey) && !this.demandRegistry.hasActiveDemand(task.resourceKey)
    );
  }

  /** 将指定卫星瓦片列表按优先级提交给统一预加载调度器（绑定 DemandSession 与 AttemptEpoch） */
  private enqueueSatTiles(
    coords: readonly TileCoord[],
    ownerPage: 'cover' | 'exploration' | 'global',
    priority: 0 | 1 | 2 | 3,
    sessionId?: DemandSessionId
  ): void {
    for (const coord of coords) {
      const key = `sat:${formatTileKey(coord)}`;
      const claimResult = sessionId ? this.demandRegistry.claim(sessionId, key) : null;
      try {
        this.preloadScheduler.enqueue({
          resourceKey: key,
          resourceType: 'sat-tile',
          ownerPage,
          priority,
          taskCategory: 'network',
          estimatedBytes: coord.z <= 2 ? 18 * 1024 : 26 * 1024,
          maxRetries: 1,
          isCached: () => isInstantSatTileCached(coord),
          execute: async (signal) => {
            const epoch = this.attemptEpochTracker.beginAttempt(key);
            try {
              const hit = isInstantSatTileCached(coord);
              const buf = await fetchInstantSatTile(coord, signal, {
                priority: priority <= 1 ? 'urgent' : 'preload',
                maxRetries: 1,
              });
              if (this.attemptEpochTracker.isCurrentAttempt(key, epoch)) {
                this.coverReadinessCoordinator.notifyL1CacheUpdated();
              }
              return { cacheHit: hit, bytes: buf.byteLength };
            } finally {
              this.attemptEpochTracker.clearIfCurrent(key, epoch);
            }
          },
        });
        if (claimResult) {
          this.demandRegistry.confirmClaim(claimResult);
        }
      } catch (err) {
        if (claimResult) {
          this.demandRegistry.rollbackClaim(claimResult);
        }
        throw err;
      }
    }
  }

  /** 将 Z1–Z2 云层瓦片提交给独立 Web Worker 后台 CPU 调度通道（零主线程 FBM 阻塞） */
  private enqueueCloudTiles(priority: 2 | 3 | 4 = 3): void {
    if (!this.cloudsAvailable) {
      return;
    }
    const maxZoom = 2;
    for (let z = 1; z <= maxZoom; z += 1) {
      const n = 1 << z;
      for (let x = 0; x < n; x += 1) {
        for (let y = 0; y < n; y += 1) {
          const key = `cloud:${z}/${x}/${y}`;
          this.preloadScheduler.enqueue({
            resourceKey: key,
            resourceType: 'cloud-tile',
            ownerPage: 'cover',
            priority,
            taskCategory: 'cpu',
            estimatedBytes: 22 * 1024,
            maxRetries: 0,
            execute: async () => {
              const hit = isCloudTileCached(z, x, y);
              const { buffer } = await generateOrGetCloudTile(z, x, y);
              return { cacheHit: hit, bytes: buffer.byteLength };
            },
          });
        }
      }
    }
  }

  /** 刷新当前视口受保护热瓦片集合（含低一级父瓦片回退键），防止淘汰正在显示的影像 */
  private refreshProtectedViewportKeys(): void {
    if (!this.map) return;
    const c = this.map.getCenter();
    const z = Math.max(0, Math.min(8, Math.round(this.map.getZoom())));
    const keys = new Set<string>();
    const currentTiles = collectPrewarmTiles(c.lng, c.lat, {
      zooms: [z],
      radius: 2,
      minZoom: 0,
      maxTiles: 25,
    });
    for (const t of currentTiles) keys.add(formatTileKey(t));
    if (z > 0) {
      const parentTiles = collectPrewarmTiles(c.lng, c.lat, {
        zooms: [z - 1],
        radius: 1,
        minZoom: 0,
        maxTiles: 9,
      });
      for (const t of parentTiles) keys.add(formatTileKey(t));
    }
    // 始终保护全球 Z0–Z1 基础底图（共 5 张）
    for (const base of collectGlobalLowZoomTiles(1)) {
      keys.add(formatTileKey(base));
    }
    setInstantSatProtectedKeys(keys);
  }

  /** 分阶段启动预加载：Phase 2 交错 P0（B1 + D-Tier0/D-Tier1）与 B2 P1 隔离，由 CoverReadinessCoordinator 统一裁决 */
  private startStartupPreload(): void {
    if (this.destroyed || this.hasStartedPreload) {
      return;
    }
    this.hasStartedPreload = true;
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    const isSlowNetwork = detectIsSlowNetwork();

    this.refreshProtectedViewportKeys();

    const activeCenter: [number, number] = this.map
      ? [this.map.getCenter().lng, this.map.getCenter().lat]
      : [COVER_GLOBE_VIEW.center[0], COVER_GLOBE_VIEW.center[1]];

    const plan = buildInterleavedCoverPreloadPlan(
      activeCenter[0],
      activeCenter[1],
      DEFAULT_GLOBE_VIEW.center[0],
      DEFAULT_GLOBE_VIEW.center[1],
      isMobile,
      isSlowNetwork
    );
    this.coverDetailZ4Tiles = plan.detailDTier2.slice();
    this.coverBackHemisphereZ2Tiles = plan.baseRemainingB2.slice();

    const ownerPage = this.isCoverMode ? 'cover' : 'exploration';
    this.coverDemandSessionId = this.demandRegistry.createSession(
      this.isCoverMode ? 'cover' : 'exploration',
      'cover-gen-1'
    );
    this.backgroundDemandSessionId = this.demandRegistry.createSession(
      'background',
      'bg-global'
    );

    // P0：交错排入 B1（Z0-Z1 + 正面 Z2）与 D-Tier0/D-Tier1 核心视口瓦片
    this.enqueueSatTiles(plan.interleavedP0, ownerPage, 0, this.coverDemandSessionId);

    // P1：B2 背面 Z2 瓦片严格隔离在后台会话，避免阻塞首屏核心瓦片
    this.enqueueSatTiles(
      plan.baseRemainingB2,
      'global',
      1,
      this.backgroundDemandSessionId
    );

    const coreTargets: CanonicalTileId[] = [
      ...plan.coreCenterDTier0,
      ...plan.coreRingDTier1,
    ].map((coord) => ({
      z: coord.z,
      x: coord.x,
      y: coord.y,
      wrap: 0,
    }));
    this.coverReadinessCoordinator.startPreloading(coreTargets);

    if (this.coverReadinessDeadlineTimerId !== null) {
      clearTimeout(this.coverReadinessDeadlineTimerId);
    }
    this.coverReadinessDeadlineTimerId = setTimeout(() => {
      this.coverReadinessDeadlineTimerId = null;
      if (!this.destroyed) {
        this.coverReadinessCoordinator.triggerTimeoutFallback();
      }
    }, COVER_READINESS_HARD_TIMEOUT_MS);

    this.callbacks.onPreloadProgress?.({
      progress: 24,
      stage: '正在优先预热全球底图与封面影像…',
      ready: false,
      generation: this.coverReadinessCoordinator.getGeneration(),
    });

    const isMobileWait = typeof window !== 'undefined' && window.innerWidth <= 768;
    void this.preloadScheduler
      .waitForBucket(
        ownerPage,
        0,
        (done, total) => {
          if (this.destroyed || this.coverReadyMs !== null) return;
          this.coverReadinessCoordinator.notifyL1CacheUpdated();
          if (this.coverReadyMs !== null) return;
          const ratio = total > 0 ? done / total : 1;
          const pct = Math.round(24 + ratio * 66);
          this.callbacks.onPreloadProgress?.({
            progress: Math.min(92, pct),
            stage: `正在加载全球基础卫星影像（${done}/${total}）…`,
            ready: false,
            generation: this.coverReadinessCoordinator.getGeneration(),
          });
        },
        isMobileWait ? 4200 : 3200
      )
      .then(() => {
        if (this.destroyed || this.coverReadyMs !== null) return;
        this.coverReadinessCoordinator.notifyL1CacheUpdated();
      });
  }

  /** 方案 C：PRELOADING 期间视口尺寸/中心变化时，平滑切换到新代目标并取消孤儿任务 */
  private rebuildCoverReadinessForViewportChange(): void {
    if (
      this.destroyed ||
      !this.map ||
      this.coverReadinessCoordinator.getState() !== 'PRELOADING'
    ) {
      return;
    }
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    const isSlowNetwork = detectIsSlowNetwork();
    const c = this.map.getCenter();
    const plan = buildInterleavedCoverPreloadPlan(
      c.lng,
      c.lat,
      DEFAULT_GLOBE_VIEW.center[0],
      DEFAULT_GLOBE_VIEW.center[1],
      isMobile,
      isSlowNetwork
    );
    this.coverDetailZ4Tiles = plan.detailDTier2.slice();
    this.coverBackHemisphereZ2Tiles = plan.baseRemainingB2.slice();

    const oldSessionId = this.coverDemandSessionId;
    const ownerPage = this.isCoverMode ? 'cover' : 'exploration';
    const nextSessionId = this.demandRegistry.createSession(
      this.isCoverMode ? 'cover' : 'exploration',
      `cover-gen-${this.coverReadinessCoordinator.getGeneration() + 1}`
    );
    this.coverDemandSessionId = nextSessionId;

    // 先用新会话认领新目标（避免共享瓦片被误杀），再释放旧会话并取消孤儿任务
    this.enqueueSatTiles(plan.interleavedP0, ownerPage, 0, nextSessionId);
    if (oldSessionId) {
      const orphans = this.demandRegistry.releaseSession(oldSessionId);
      this.cancelOrphanedDemandKeys(orphans);
    }

    const nextTargets: CanonicalTileId[] = [
      ...plan.coreCenterDTier0,
      ...plan.coreRingDTier1,
    ].map((coord) => ({
      z: coord.z,
      x: coord.x,
      y: coord.y,
      wrap: 0,
    }));
    this.coverReadinessCoordinator.rebuildGenerationForViewportChange(nextTargets);
    this.publishRuntimeDiag();
  }

  /** CoverReadinessCoordinator 终态统一收口（READY 或 TIMEOUT_FALLBACK） */
  private handleCoverReadinessTerminal(
    reason: CoverReadinessTerminalReason,
    snapshot: CoverReadinessSnapshot
  ): void {
    if (this.destroyed) return;
    if (this.coverReadinessDeadlineTimerId !== null) {
      clearTimeout(this.coverReadinessDeadlineTimerId);
      this.coverReadinessDeadlineTimerId = null;
    }

    // 终态交接：先由 background 会话接管后台细节与背面 Z2 瓦片，再释放封面会话
    if (!this.backgroundDemandSessionId) {
      this.backgroundDemandSessionId = this.demandRegistry.createSession(
        'background',
        'bg-global'
      );
    }
    if (this.coverBackHemisphereZ2Tiles.length > 0) {
      this.enqueueSatTiles(
        this.coverBackHemisphereZ2Tiles,
        'global',
        1,
        this.backgroundDemandSessionId
      );
    }
    if (this.isCoverMode && this.coverDetailZ4Tiles.length > 0) {
      this.enqueueSatTiles(
        this.coverDetailZ4Tiles,
        'cover',
        2,
        this.backgroundDemandSessionId
      );
    }
    if (this.coverDemandSessionId) {
      const oldCoverId = this.coverDemandSessionId;
      this.coverDemandSessionId = null;
      const orphans = this.demandRegistry.releaseSession(oldCoverId);
      this.cancelOrphanedDemandKeys(orphans);
    }

    this.finalizeCoverAndScheduleBackground(
      this.coverDetailZ4Tiles,
      reason,
      snapshot.generation
    );
  }

  /** 探索态点击挂卡/行程飞行前预热目标 Z4–Z6 瓦片（严格不改变相机路径、时长与动画曲线） */
  private boostExplorationTargetTiles(lng: number, lat: number, targetZoom: number): void {
    if (this.destroyed) return;
    const clampedZ = Math.max(4, Math.min(6, Math.round(targetZoom)));
    const zooms = clampedZ > 4 ? [4, clampedZ] : [4];
    const targetTiles = collectPrewarmTiles(lng, lat, {
      zooms,
      radius: 1,
      minZoom: 0,
      maxTiles: 10,
    });
    const oldSessionId = this.explorationDemandSessionId;
    const nextSessionId = this.demandRegistry.createSession('exploration', 'explore-boost');
    this.explorationDemandSessionId = nextSessionId;

    this.enqueueSatTiles(targetTiles, 'exploration', 0, nextSessionId);
    if (oldSessionId) {
      const orphans = this.demandRegistry.releaseSession(oldSessionId);
      this.cancelOrphanedDemandKeys(orphans);
    }
  }

  /** 阶段 B：封面核心已就绪 → 立刻开放可交互，再温和利用动画/空闲时间预热 P2/P3/P5 */
  private finalizeCoverAndScheduleBackground(
    coverDetailZ4: readonly TileCoord[],
    terminalReason: CoverReadinessTerminalReason,
    generation: number
  ): void {
    if (this.destroyed) return;

    const markCoverDone = () => {
      if (this.destroyed || this.coverReadyMs !== null) return;
      this.coverReadyMs = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
          this.bootAtMs
      );
      const readySatStats = getInstantSatCacheStats();
      this.cachedSatTilesAtCoverReady = readySatStats.entryCount;
      this.cachedSatBytesAtCoverReady = readySatStats.totalBytes;
      this.preloadScheduler.transitionTo(
        this.isCoverMode ? 'INTRO_ANIMATING' : 'EXPLORATION_ACTIVE'
      );
      this.callbacks.onPreloadProgress?.({
        progress: 100,
        stage: '封面地球已就绪，正在后台准备探索地图…',
        ready: true,
        terminalReason,
        generation,
      });
      this.publishRuntimeDiag();

      // P2：补足封面 Z4 细节与探索周边
      if (this.isCoverMode && coverDetailZ4.length > 0) {
        this.enqueueSatTiles(
          coverDetailZ4,
          'cover',
          2,
          this.backgroundDemandSessionId ?? undefined
        );
      }

      // P3：通过独立 Web Worker 后台预生成 Z1–Z2 云层（零主线程阻塞）
      this.enqueueCloudTiles(3);

      // P4 轻量离线边界预热（封面就绪后空闲期懒加载，零阻塞首屏）
      this.scheduleBoundaryPreload();

      // P5：如果有延后登记的画廊照片 URL，在封面就绪后空闲期温和预解码
      this.flushLowPriorityImages();
    };

    if (terminalReason === 'timeout-fallback') {
      markCoverDone();
      return;
    }

    if (this.map && !this.map.isMoving()) {
      this.map.once('idle', markCoverDone);
    }
    this.preloadIdleTimerId = setTimeout(markCoverDone, 480);
  }

  /** P4：仅在进入探索态后才延后探测并挂载 DEM/Hillshade，确保封面阶段零 DEM 请求 */
  private scheduleDeferredTerrainInit(): void {
    if (this.destroyed || this.terrainInitStarted || this.projection !== 'globe') {
      return;
    }
    this.terrainInitStarted = true;
    this.preloadScheduler.enqueue({
      resourceKey: 'dem:aws-terrarium-probe',
      resourceType: 'dem-probe',
      ownerPage: 'exploration',
      priority: 4,
      taskCategory: 'network',
      estimatedBytes: 96 * 1024,
      maxRetries: 0,
      execute: async () => {
        await this.initTerrainNonBlocking();
      },
    });
  }

  /** P5：供页面登记非首屏画廊照片预解码任务，严禁抢占封面首屏卫星带宽 */
  scheduleLowPriorityImages(urls: readonly string[]): void {
    if (this.destroyed || urls.length === 0) {
      return;
    }
    for (const url of urls) {
      if (url && !this.pendingLowPriorityImages.includes(url)) {
        this.pendingLowPriorityImages.push(url);
      }
    }
    if (this.coverReadyMs !== null) {
      this.flushLowPriorityImages();
    }
  }

  private flushLowPriorityImages(): void {
    if (this.destroyed || this.pendingLowPriorityImages.length === 0) {
      return;
    }
    const urls = this.pendingLowPriorityImages.splice(0, 6);
    for (const url of urls) {
      this.preloadScheduler.enqueue({
        resourceKey: `img:${url}`,
        resourceType: 'image',
        ownerPage: 'exploration',
        priority: 5,
        taskCategory: 'network',
        estimatedBytes: 120 * 1024,
        maxRetries: 0,
        execute: () =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => resolve();
            img.onerror = () => resolve();
            img.src = url;
          }),
      });
    }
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
    if (this.destroyed || this.isProgrammaticSpinJump) {
      return;
    }
    this.isUserMovingCamera = true;
    this.containerEl.classList.add('tja-is-dragging');
    // 交互让位红线：开始拖动/缩放时立刻暂停低优先级后台预加载，把全部网络与 CPU 让给当前视口
    if (this.map) {
      const c = this.map.getCenter();
      this.lastMoveCenter = [c.lng, c.lat];
    }
    this.preloadScheduler.setInteracting(true);
    if (this.isCoverMode) {
      this.preloadScheduler.transitionTo('COVER_INTERACTING');
    }
  };

  private readonly handleMapMove = (): void => {
    if (this.destroyed) {
      return;
    }
    this.emitCameraTelemetry();
    this.hemisphereDepth.scheduleUpdate();
    // 实时监视手势缩小倍率：处于国家/省份内部浏览时，用户滚轮或双指缩小一旦越过退出倍率即自动平滑恢复全球/上一级视图
    if (!this.isProgrammaticSpinJump) {
      this.evaluateImmediateAutoExitOnZoomOut();
    }
    // 只在用户视角运动期间续期；程序自转 jumpTo 不会把自己的恢复计时器不断推后。
    if (this.isCoverMode && !this.isProgrammaticSpinJump) {
      this.scheduleAutoRotateResume();
    }
  };

  private readonly handleMapMoveEnd = (): void => {
    if (this.destroyed || this.isProgrammaticSpinJump) {
      return;
    }
    this.isUserMovingCamera = false;
    this.containerEl.classList.remove('tja-is-dragging', 'tja-is-zooming');
    this.syncMarkersToMap(false);
    this.hemisphereDepth.updateNow();
    this.scheduleCollisionLayout();
    this.refreshProtectedViewportKeys();

    // 当前视口优先级最高：停下后立即补齐当前中心 Z2/Z3 瓦片并按方向预测下一批 P1 瓦片
    if (this.map) {
      const c = this.map.getCenter();
      const curZ = Math.max(2, Math.min(8, Math.round(this.map.getZoom())));
      const currentFocusTiles = collectPrewarmTiles(c.lng, c.lat, {
        zooms: curZ >= 3 ? [2, curZ] : [2],
        radius: 1,
        minZoom: 0,
        maxTiles: 12,
      });
      this.enqueueSatTiles(
        currentFocusTiles,
        this.isCoverMode ? 'cover' : 'exploration',
        0
      );

      if (this.lastMoveCenter) {
        let dLng = c.lng - this.lastMoveCenter[0];
        if (dLng > 180) dLng -= 360;
        if (dLng < -180) dLng += 360;
        const dLat = c.lat - this.lastMoveCenter[1];
        if (Math.hypot(dLng, dLat) >= 2.5) {
          const ahead = collectDirectionalLookaheadTiles(
            c.lng,
            c.lat,
            dLng,
            dLat,
            this.map.getZoom(),
            6
          );
          this.enqueueSatTiles(
            ahead,
            this.isCoverMode ? 'cover' : 'exploration',
            1
          );
        }
      }
      this.lastMoveCenter = [c.lng, c.lat];
    }
    if (this.coverReadinessCoordinator.getState() === 'PRELOADING') {
      this.rebuildCoverReadinessForViewportChange();
    }
    this.preloadScheduler.setInteracting(false);
    if (this.isCoverMode && this.coverReadyMs !== null) {
      this.preloadScheduler.transitionTo('COVER_READY');
    }
    if (this.map && !this.isCameraAnimating) {
      const z = this.map.getZoom();
      if (!this.evaluateImmediateAutoExitOnZoomOut()) {
        this.scheduleAutoZoomEvaluation(z);
      }
      this.lastCameraZoomForAutoNav = z;
    }
  };

  private readonly handleMapZoomStart = (): void => {
    if (this.destroyed) {
      return;
    }
    this.isUserMovingCamera = true;
    this.containerEl.classList.add('tja-is-zooming');
    this.clearAutoZoomTimer();
  };

  private readonly handleMapZoomEnd = (): void => {
    if (this.destroyed) {
      return;
    }
    this.isUserMovingCamera = false;
    this.syncMarkersToMap(false);
    this.syncTerrainToMap();
    this.hemisphereDepth.scheduleUpdate();
    this.scheduleCollisionLayout();
    this.emitInteractionState();
    // 注意：MapLibre 每次缩放结束都会紧接着触发 moveend，此处不再覆写 lastCameraZoomForAutoNav 或重复排入定时器，
    // 避免 zoomend 与 moveend 同毫秒互相取消导致手势缩小/放大无法触发自动进退；仅实时检查是否已越过退出倍率
    if (this.map && !this.isCameraAnimating) {
      this.evaluateImmediateAutoExitOnZoomOut();
    }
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
      // 双重守卫：未落在地球模型表面上（星空空白区）严禁触发跳转
      if (!this.isLocalPointOnGlobeSurface(event.point.x, event.point.y)) {
        this.pointerDownPos = null;
        return;
      }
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
    this.boostExplorationTargetTiles(location.lng, location.lat, targetZoom);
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
    if (cluster.regionGroup) {
      this.enterRegionGroup(cluster.regionGroup, 'click');
      return;
    }
    const currentZoom = this.map.getZoom();
    const atMaxZoom = currentZoom >= MAP_ZOOM_LIMITS.maxZoom - 0.15;
    if (!cluster.canExpandByZoom || atMaxZoom) {
      const focusZoom = Math.min(Math.max(currentZoom, 6.2), MAP_ZOOM_LIMITS.maxZoom);
      this.boostExplorationTargetTiles(
        cluster.lnglat[0],
        cluster.lnglat[1],
        focusZoom
      );
      this.runCameraTransition(
        {
          center: cluster.lnglat,
          zoom: focusZoom,
          pitch: this.projection === 'globe' ? Math.min(this.map.getPitch(), 34) : 0,
          bearing: this.projection === 'globe' ? this.map.getBearing() : 0,
        },
        480
      );
      this.callbacks.onClusterSelect?.(cluster);
      return;
    }
    const targetZoom = Math.min(cluster.expandZoom, MAP_ZOOM_LIMITS.maxZoom);
    this.boostExplorationTargetTiles(
      cluster.lnglat[0],
      cluster.lnglat[1],
      targetZoom
    );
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

  private clearAutoZoomTimer(): void {
    if (this.autoZoomTimerId !== null) {
      clearTimeout(this.autoZoomTimerId);
      this.autoZoomTimerId = null;
    }
  }

  private captureRegionCameraSnapshot(): RegionCameraSnapshot | null {
    if (!this.map) return null;
    const center = this.map.getCenter();
    return {
      center: [center.lng, center.lat],
      zoom: this.map.getZoom(),
      pitch: this.map.getPitch(),
      bearing: this.map.getBearing(),
      isGlobe: this.projection === 'globe',
      isAutoRotateEnabled: this.isAutoRotateEnabled,
    };
  }

  private emitRegionState(): void {
    this.callbacks.onRegionStateChange?.(
      buildUiRegionNavigationState(this.regionNavState, this.hierarchyIndex)
    );
  }

  /** 进入目标区域浏览态，严格隔离其他国家/省份地点并记录相机快照栈 */
  private enterRegionGroup(
    group: RegionGroupNode,
    trigger: 'click' | 'auto-zoom'
  ): void {
    if (this.destroyed || !this.map) {
      return;
    }
    const nextState = buildNavStateForGroup(group);
    if (isSameNavState(this.regionNavState, nextState)) {
      return;
    }
    this.clearAutoZoomTimer();

    if (this.isAutoRotateEnabled) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
      this.emitInteractionState();
    }

    const currentSnapshot = this.captureRegionCameraSnapshot();
    const isGlobe = this.projection === 'globe';
    const currentZoom = this.map.getZoom();
    const thresholds = computeAutoZoomThresholds(
      group,
      isGlobe,
      currentZoom,
      this.isCompactViewport()
    );

    if (currentSnapshot) {
      this.regionCameraStack.push({
        fromState: this.regionNavState,
        snapshot: currentSnapshot,
        enteredAtZoom: currentZoom,
        enterThresholdZoom: thresholds.enterZoom,
        exitThresholdZoom: thresholds.exitZoom,
      });
    }

    // 切换区域时先清理旧偏移记忆与跨区选中态
    this.previousOffsets.clear();
    this.previousHiddenIds.clear();
    if (
      this.selectedLocationId &&
      !group.memberLocationIds.includes(this.selectedLocationId)
    ) {
      this.selectedLocationId = null;
      this.callbacks.onLocationSelect?.(null);
    }

    this.regionNavState = nextState;
    this.syncMarkersToMap(false);
    this.emitRegionState();
    this.publishRuntimeDiag();

    if (trigger === 'click') {
      const target = computeRegionCameraTarget(
        group,
        isGlobe,
        MAP_ZOOM_LIMITS.maxZoom,
        this.isCompactViewport()
      );
      this.boostExplorationTargetTiles(
        target.center[0],
        target.center[1],
        target.zoom
      );
      this.isProgrammaticRegionTransition = true;
      this.runCameraTransition(
        {
          center: target.center,
          zoom: target.zoom,
          pitch: target.pitch,
          bearing: isGlobe ? this.map.getBearing() : 0,
          padding: ZERO_CAMERA_PADDING,
        },
        740
      );
    }
  }

  /**
   * 实时监视缩小倍率自动退出（滚轮、触控板、手机双指捏合及缩小按钮全路径生效）：
   * - 一旦处于国家/省份内部浏览状态，且缩放倍率降到退出阈值以下（桌面端 <= 2.70 回全球，移动端 <= 1.95 回全球），
   *   立即自动平滑切回上一级 / 全球视图，无需再点击左下角缩小按钮或左上角返回按钮，也不打断用户当前缩放手势。
   */
  private evaluateImmediateAutoExitOnZoomOut(): boolean {
    const now =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (
      this.destroyed ||
      !this.map ||
      this.isCoverMode ||
      !this.styleLoaded ||
      this.isCameraAnimating ||
      this.isProgrammaticRegionTransition ||
      this.regionNavState.mode === 'WORLD'
    ) {
      return false;
    }

    const zoomNow = this.map.getZoom();
    const isGlobe = this.projection === 'globe';
    const compact = this.isCompactViewport();
    const exitEval = evaluateAutoExitSteps({
      state: this.regionNavState,
      index: this.hierarchyIndex,
      zoom: zoomNow,
      isGlobe,
      cameraStack: this.regionCameraStack,
      compact,
    });
    if (!exitEval) {
      return false;
    }

    this.clearAutoZoomTimer();
    for (let i = 0; i < exitEval.popCount; i += 1) {
      this.regionCameraStack.pop();
    }
    this.previousOffsets.clear();
    this.previousHiddenIds.clear();
    this.regionNavState = exitEval.nextState;
    this.lastCameraZoomForAutoNav = zoomNow;
    this.suppressAutoNavUntilMs = now + 420;
    this.syncMarkersToMap(false);
    this.flushCollisionLayoutNow();
    this.emitRegionState();
    this.publishRuntimeDiag();
    return true;
  }

  /**
   * 相机稳定后评估自动缩放进入/退出（带 320ms 滞回防抖，防止边界抖动）：
   * - WORLD 仅允许自动进入中国总览 / 欧洲 / 非欧多地点国家（台湾与新疆恒归中国 CN）
   * - CHINA_OVERVIEW 允许自动进入任意 >= 1 处地点的中国省份
   * - REGION_DETAIL 与 PROVINCE_DETAIL 永久禁止自动继续下钻
   */
  private scheduleAutoZoomEvaluation(currentZoom: number): void {
    this.clearAutoZoomTimer();
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (
      this.destroyed ||
      !this.map ||
      this.isCoverMode ||
      !this.styleLoaded ||
      this.isCameraAnimating ||
      this.isProgrammaticRegionTransition ||
      now < this.suppressAutoNavUntilMs ||
      (this.regionNavState.mode === 'WORLD' && !this.worldBoundaries)
    ) {
      return;
    }

    const prevZoom = this.lastCameraZoomForAutoNav;
    const isZoomingOut = prevZoom !== null && currentZoom < prevZoom - 0.04;
    const isZoomingIn = prevZoom !== null && currentZoom > prevZoom + 0.04;
    if (!isZoomingOut && !isZoomingIn) {
      return;
    }

    this.autoZoomTimerId = setTimeout(() => {
      this.autoZoomTimerId = null;
      if (
        this.destroyed ||
        !this.map ||
        this.isCoverMode ||
        this.isCameraAnimating ||
        this.isProgrammaticRegionTransition
      ) {
        return;
      }
      const zoomNow = this.map.getZoom();
      const center = this.map.getCenter();
      const isGlobe = this.projection === 'globe';

      if (isZoomingOut && this.regionNavState.mode !== 'WORLD') {
        this.evaluateImmediateAutoExitOnZoomOut();
        return;
      }

      if (isZoomingIn) {
        const enterEval = evaluateAutoEnterTarget({
          state: this.regionNavState,
          index: this.hierarchyIndex,
          centerLngLat: [center.lng, center.lat],
          zoom: zoomNow,
          isGlobe,
          worldBoundaries: this.worldBoundaries,
          chinaBoundaries: this.chinaBoundaries,
        });
        if (enterEval) {
          this.enterRegionGroup(enterEval.group, 'auto-zoom');
        }
      }
    }, AUTO_ZOOM_STABLE_DELAY_MS);
  }

  /** 打断在途区域/相机动画并锁定当前镜头，避免返回层级时被旧动画或自动缩放拉走 */
  private freezeCameraAtCurrentPoseForLayerReturn(): void {
    this.clearAutoZoomTimer();
    this.clearCameraAnimationListener();
    this.stopAutoRotateLoop();
    this.isCameraAnimating = false;
    this.isProgrammaticRegionTransition = false;
    this.isUserMovingCamera = false;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.suppressAutoNavUntilMs = now + 700;
    if (this.map) {
      this.lastCameraZoomForAutoNav = this.map.getZoom();
      if (this.map.isMoving()) {
        this.map.stop();
      }
      this.lastCameraZoomForAutoNav = this.map.getZoom();
    }
    this.containerEl.classList.remove('tja-is-dragging', 'tja-is-zooming');
  }

  /**
   * 仅切换数据层级至 WORLD（清理区域过滤与栈，供 resetGlobeView / 需要保留视角时复用）
   */
  returnToWorldPreservingCamera(): void {
    if (this.destroyed) {
      return;
    }
    this.freezeCameraAtCurrentPoseForLayerReturn();
    if (
      this.regionNavState.mode === 'WORLD' &&
      this.regionCameraStack.length === 0
    ) {
      return;
    }
    this.regionCameraStack.length = 0;
    this.previousOffsets.clear();
    this.previousHiddenIds.clear();
    this.regionNavState = createWorldNavState();
    this.syncMarkersToMap(false);
    // 立即同步清零复用挂卡的局部偏移与连接线，避免在随后飞行动画期间残留旧偏移
    this.flushCollisionLayoutNow();
    this.emitRegionState();
    this.publishRuntimeDiag();
  }

  /**
   * 严格四态区域导航入口：
   * - regionId 为 null：与左下角「地球」按钮一致，返回 WORLD 并平滑拉远至全球视角 (Z 2.55)
   * - regionId 为当前激活区域：安全空操作（不重复导航、不抖动镜头）
   * - regionId 为父级区域（如从江苏省点击中国）：回到中国总览并平滑拉远至中国总览视角
   * - regionId 为下级/其他区域：平滑飞入目标区域
   */
  navigateToRegion(regionId: string | null): void {
    if (this.destroyed || !this.map) {
      return;
    }
    if (regionId === null) {
      this.resetGlobeView();
      return;
    }

    const group = this.hierarchyIndex.groupsById.get(regionId);
    if (!group) {
      return;
    }

    const targetState = buildNavStateForGroup(group);
    if (isSameNavState(this.regionNavState, targetState)) {
      return;
    }

    // 从省级面包屑点击返回中国总览：与「← 返回中国」按钮共用 stepBackRegion()，平滑拉远回中国总览视角
    if (
      regionId === CHINA_GROUP_ID &&
      this.regionNavState.mode === 'PROVINCE_DETAIL'
    ) {
      this.stepBackRegion();
      return;
    }

    this.clearAutoZoomTimer();
    if (this.isAutoRotateEnabled) {
      this.isAutoRotateEnabled = false;
      this.stopAutoRotateLoop();
      this.emitInteractionState();
    }
    this.enterRegionGroup(group, 'click');
  }

  /**
   * 返回上一级浏览态（带对应层级的动态拉远过程）：
   * - 返回 WORLD（点击「← 返回世界」）时直接委托 resetGlobeView()，与左下角「地球」按钮保持一致拉远至 Z 2.55
   * - 从 PROVINCE_DETAIL 返回 CHINA_OVERVIEW（点击「← 返回中国」或面包屑「中国」）时，平滑拉远回中国总览视角
   */
  stepBackRegion(): void {
    if (this.destroyed || this.regionNavState.mode === 'WORLD') {
      return;
    }
    const nextState = reconcileNavStateWithIndex(
      getParentNavState(this.regionNavState),
      this.hierarchyIndex
    );

    if (nextState.mode === 'WORLD') {
      this.resetGlobeView();
      return;
    }

    this.freezeCameraAtCurrentPoseForLayerReturn();
    while (
      this.regionCameraStack.length > 0 &&
      this.regionCameraStack[this.regionCameraStack.length - 1].fromState.mode !==
        'WORLD'
    ) {
      this.regionCameraStack.pop();
    }
    this.previousOffsets.clear();
    this.previousHiddenIds.clear();
    this.regionNavState = nextState;
    this.syncMarkersToMap(false);
    this.flushCollisionLayoutNow();
    this.emitRegionState();
    this.publishRuntimeDiag();

    if (nextState.mode === 'CHINA_OVERVIEW' && this.map) {
      const cnGroup = this.hierarchyIndex.groupsById.get(CHINA_GROUP_ID);
      if (cnGroup) {
        const isGlobe = this.projection === 'globe';
        const target = computeRegionCameraTarget(
          cnGroup,
          isGlobe,
          MAP_ZOOM_LIMITS.maxZoom,
          this.isCompactViewport()
        );
        this.boostExplorationTargetTiles(
          target.center[0],
          target.center[1],
          target.zoom
        );
        this.isProgrammaticRegionTransition = true;
        this.runCameraTransition(
          {
            center: target.center,
            zoom: target.zoom,
            pitch: target.pitch,
            bearing: isGlobe ? this.map.getBearing() : 0,
            padding: ZERO_CAMERA_PADDING,
          },
          700
        );
      }
    }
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
    const map = this.map;
    const compact = window.innerWidth <= 768;
    const zoom = map.getZoom();

    // 严格区域过滤：先依据四态 RegionNavState 过滤数据集，绝不把其他国家/省份地点传入 MarkerManager
    const { renderItems } = buildScopedRenderItemsForNavState(
      this.hierarchyIndex,
      this.regionNavState
    );

    const updated = this.markerManager.sync(map, this.currentLocations, {
      zoom,
      showPhotos: this.showPhotos,
      selectedLocationId: this.selectedLocationId,
      renderItems,
      compact,
      maxZoom: MAP_ZOOM_LIMITS.maxZoom,
      force,
    });
    if (updated || force) {
      this.hemisphereDepth.updateNow();
    }
    this.scheduleCollisionLayout();
  }

  private flushCollisionLayoutNow(): void {
    if (this.collisionRafId !== null) {
      window.cancelAnimationFrame(this.collisionRafId);
      this.collisionRafId = null;
    }
    this.updateCollisionLayoutNow();
  }

  private scheduleCollisionLayout(): void {
    if (
      this.destroyed ||
      this.collisionRafId !== null ||
      this.isUserMovingCamera
    ) {
      return;
    }
    this.collisionRafId = window.requestAnimationFrame(() => {
      this.collisionRafId = null;
      if (!this.isUserMovingCamera) {
        this.updateCollisionLayoutNow();
      }
    });
  }

  private updateCollisionLayoutNow(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    if (this.isCoverMode) {
      this.previousOffsets.clear();
      this.previousHiddenIds.clear();
      this.markerManager.applyCollisionLayout(new Map());
      return;
    }
    const tracked = this.markerManager.getTrackedItems();
    if (tracked.length === 0) {
      this.previousOffsets.clear();
      this.previousHiddenIds.clear();
      return;
    }

    const containerRect = this.containerEl.getBoundingClientRect();
    const mapCenter = this.map.getCenter();
    const centerLngLat: [number, number] = [mapCenter.lng, mapCenter.lat];
    const isGlobe = this.projection === 'globe';
    const interactingId = this.markerManager.getInteractingMarkerId();
    const candidates: ProjectedMarkerCandidate[] = [];
    for (let i = 0; i < tracked.length; i += 1) {
      const item = tracked[i];
      const pt = this.map.project(item.lnglat);
      const isSelected = Boolean(
        this.selectedLocationId &&
          (item.locationId === this.selectedLocationId ||
            item.memberLocationIds.includes(this.selectedLocationId))
      );
      const rawHemi = item.inner.dataset.hemisphereVisibility;
      const hemi =
        rawHemi === 'back' || rawHemi === 'horizon' || rawHemi === 'front'
          ? rawHemi
          : undefined;
      candidates.push({
        id: item.id,
        kind: item.kind,
        x: pt.x,
        y: pt.y,
        isFarside: item.inner.classList.contains('tja-is-farside'),
        hemisphereVisibility: hemi,
        isSelected,
        isInteracting: item.id === interactingId,
        hasSpecial: item.hasSpecial,
        publishedJournalCount: item.publishedJournalCount,
        scale: computeHemisphereDepthScale(centerLngLat, item.lnglat, isGlobe),
      });
    }

    const zoom = this.map.getZoom();
    const isWorldLevel = this.regionNavState.mode === 'WORLD';
    const adjustments = computeMarkerCollisionLayout(candidates, this.obstacleRects, {
      zoom,
      showPhotos: this.showPhotos,
      viewportOffset: { left: containerRect.left, top: containerRect.top },
      viewportWidth: containerRect.width,
      viewportHeight: containerRect.height,
      compact: window.innerWidth <= 768,
      disableLocalAvoidance: isWorldLevel,
      previousOffsets: isWorldLevel ? undefined : this.previousOffsets,
      previousHiddenIds: this.previousHiddenIds,
      isPointOnGlobeSurface:
        isGlobe && zoom <= 4.6
          ? (localX, localY) => this.isLocalPointOnGlobeSurface(localX, localY)
          : undefined,
    });

    this.previousHiddenIds.clear();
    this.previousOffsets.clear();
    for (const [id, adj] of adjustments) {
      if (adj.hemisphereVisibility !== 'back') {
        this.previousOffsets.set(id, { x: adj.fanX, y: adj.fanY });
      }
    }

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

    this.coverReadinessCoordinator.handleSourceError(event as SourceErrorEventLike);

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

  private readonly handleWheelInteraction = (): void => {
    this.handleUserInteraction();
    if (this.isCoverMode) {
      this.scheduleAutoRotateResume();
    }
  };

  private readonly handleUserInteractionEnd = (): void => {
    if (this.isCoverMode) {
      this.scheduleAutoRotateResume();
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
    this.contextLostCount += 1;
    this.publishRuntimeDiag();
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
        if (this.coverReadinessCoordinator.getState() === 'PRELOADING') {
          this.rebuildCoverReadinessForViewportChange();
        }
        this.syncMarkersToMap(false);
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

  private scheduleAutoRotateResume(delay = AUTO_ROTATE_RESUME_DELAY_MS): void {
    if (
      this.destroyed ||
      !this.map ||
      !this.isCoverMode ||
      !this.isAutoRotateEnabled ||
      this.reducedMotion ||
      this.projection !== 'globe' ||
      this.introActive ||
      this.isCameraAnimating ||
      this.spinRafId !== null
    ) {
      return;
    }
    // 移动期间只续期，不反复创建/销毁定时器；已排定的检查会在截止时间之后重新定时。
    this.autoRotateResumeAt = performance.now() + delay;
    if (this.autoRotateResumeTimerId === null) {
      this.autoRotateResumeTimerId = window.setTimeout(
        this.tryResumeAutoRotate,
        delay
      );
    }
  }

  private readonly tryResumeAutoRotate = (): void => {
    this.autoRotateResumeTimerId = null;
    if (
      this.destroyed ||
      !this.map ||
      !this.isCoverMode ||
      !this.isAutoRotateEnabled ||
      this.reducedMotion ||
      this.projection !== 'globe' ||
      this.introActive ||
      this.isCameraAnimating
    ) {
      return;
    }
    const remainingMs = this.autoRotateResumeAt - performance.now();
    if (remainingMs > 20) {
      this.autoRotateResumeTimerId = window.setTimeout(
        this.tryResumeAutoRotate,
        Math.ceil(remainingMs)
      );
      return;
    }
    if (this.map.isMoving()) {
      this.scheduleAutoRotateResume(AUTO_ROTATE_RESUME_RETRY_MS);
      return;
    }
    this.syncAutoRotateLoop();
  };

  private stopAutoRotateLoop(): void {
    if (this.spinRafId !== null) {
      window.cancelAnimationFrame(this.spinRafId);
      this.spinRafId = null;
    }
    if (this.autoRotateResumeTimerId !== null) {
      window.clearTimeout(this.autoRotateResumeTimerId);
      this.autoRotateResumeTimerId = null;
    }
    this.autoRotateResumeAt = 0;
  }

  private clearCameraAnimationListener(): void {
    if (this.hasCameraMoveEndListener && this.map) {
      this.map.off('moveend', this.handleCameraMoveEnd);
    }
    this.hasCameraMoveEndListener = false;
  }

  private readonly handleCameraMoveEnd = (): void => {
    this.clearCameraAnimationListener();
    const wasProgrammaticRegion = this.isProgrammaticRegionTransition;
    this.isCameraAnimating = false;
    this.isProgrammaticRegionTransition = false;
    this.isUserMovingCamera = false;
    if (this.destroyed) {
      return;
    }
    if (this.map) {
      const z = this.map.getZoom();
      if (!wasProgrammaticRegion) {
        if (!this.evaluateImmediateAutoExitOnZoomOut()) {
          this.scheduleAutoZoomEvaluation(z);
        }
      }
      this.lastCameraZoomForAutoNav = z;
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

    // MapLibre 6 不再在 Map 公共类型上暴露 isEasing()；easeTo() 后公开的 isMoving() 同步为 true。
    if (this.map.isMoving()) {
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
        // 标记为程序自转步进，避免反复触发 movestart/moveend 导致挂卡抖动与误暂停后台预加载；
        // WORLD 态已启用 disableLocalAvoidance=true（零位移），自转期间定时刷新仅实时更新面板遮挡态，
        // 避免挂卡转离右侧画廊预览窗后残留 tja-is-occluded 导致无法点击
        try {
          this.isProgrammaticSpinJump = true;
          this.map.jumpTo({ center: [nextLng, center.lat] });
        } finally {
          this.isProgrammaticSpinJump = false;
        }
        if (
          !this.isCoverMode &&
          this.regionNavState.mode === 'WORLD' &&
          now - this.lastAutoRotateOcclusionAt >= AUTO_ROTATE_OCCLUSION_REFRESH_MS
        ) {
          this.lastAutoRotateOcclusionAt = now;
          this.scheduleCollisionLayout();
        }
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
      this.preloadScheduler.transitionTo('COVER_READY');
    } else {
      this.map.scrollZoom.enable();
      this.map.doubleClickZoom.enable();
      if (this.firstExploreMs === null) {
        this.firstExploreMs = Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
            this.bootAtMs
        );
      }
      // 切换进入探索态：立刻提权探索资源；仅在用户已开启 3D 地形时才探测挂载 DEM
      this.preloadScheduler.transitionTo('EXPLORATION_ACTIVE');
      if (this.showTerrainLayer) {
        this.scheduleDeferredTerrainInit();
      }
    }
    this.applyHybridVisibilityToMap();
    this.applyCloudsVisibilityToMap();
    this.syncRoutesToMap();
    this.syncTerrainToMap();
    if (!isCover) {
      this.scheduleBoundaryPreload();
      this.hemisphereDepth.updateNow();
    }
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
      if (this.isCoverMode && this.coverReadyMs !== null) {
        this.preloadScheduler.transitionTo('COVER_READY');
      }
      this.syncAutoRotateLoop();
    }
  }

  private isCompactViewport(): boolean {
    return typeof window !== 'undefined' && window.innerWidth <= 768;
  }

  /** 返回当前视口对应的全球默认缩放倍率（桌面保持 2.55 不变，移动端收窄至 1.65） */
  private getGlobalResetZoom(): number {
    return this.isCompactViewport()
      ? MOBILE_GLOBAL_RESET_ZOOM
      : GLOBAL_RESET_VIEW.zoom;
  }

  /** 从封面平滑飞入档案馆探索态：同时将封面 padding 归零恢复标准探索构图 */
  enterArchiveFromCover(targetLngLat?: [number, number] | null): void {
    if (this.destroyed || !this.map) {
      return;
    }
    this.setCoverMode(false);
    const cur = this.map.getCenter();
    const center: [number, number] = targetLngLat ?? [cur.lng, cur.lat];
    const targetZoom = targetLngLat
      ? this.isCompactViewport()
        ? 3.3
        : 4.2
      : this.getGlobalResetZoom();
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
    this.regionCameraStack.length = 0;
    this.regionNavState = createWorldNavState();
    this.previousOffsets.clear();
    this.previousHiddenIds.clear();
    this.clearAutoZoomTimer();
    this.markerManager.syncSelection(null);
    this.emitRegionState();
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

  /**
   * 往返投影一致性判定：判断相对于地图容器的坐标 (localX, localY) 是否真正命中 3D 地球模型表面
   * 落在球面上时 unproject -> project 会回到原点附近（误差 < 2.4px）；落在星空区域会被钳制到地平线切点
   */
  private isLocalPointOnGlobeSurface(localX: number, localY: number): boolean {
    if (!this.map || this.projection !== 'globe') {
      return false;
    }
    try {
      const ll = this.map.unproject([localX, localY]);
      if (!Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) {
        return false;
      }
      if (Math.abs(ll.lat) > 85.05) {
        return false;
      }
      const back = this.map.project(ll);
      if (!Number.isFinite(back.x) || !Number.isFinite(back.y)) {
        return false;
      }
      return Math.hypot(back.x - localX, back.y - localY) < 2.4;
    } catch {
      return false;
    }
  }

  /** 封面态捕获阶段拦截：鼠标或触摸点落在地球外的星空区域时彻底阻断拖动与点击跳转 */
  private readonly handleCoverSurfaceGuard = (event: Event): void => {
    if (this.destroyed || !this.isCoverMode || !this.map) {
      return;
    }
    let clientX: number | null = null;
    let clientY: number | null = null;
    if ('touches' in event) {
      const touchEvt = event as TouchEvent;
      const t = touchEvt.touches[0] ?? touchEvt.changedTouches[0];
      if (t) {
        clientX = t.clientX;
        clientY = t.clientY;
      }
    } else if ('clientX' in event) {
      const mouseEvt = event as MouseEvent;
      clientX = mouseEvt.clientX;
      clientY = mouseEvt.clientY;
    }
    if (clientX === null || clientY === null) {
      return;
    }
    const rect = this.containerEl.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    if (!this.isLocalPointOnGlobeSurface(localX, localY)) {
      event.stopPropagation();
      if (event.cancelable) {
        event.preventDefault();
      }
    }
  };

  /** 将屏幕坐标投影为经纬度（仅光标真正位于地球模型表面上时返回坐标，星空区域返回 null） */
  projectScreenToLngLat(x: number, y: number): [number, number] | null {
    if (this.destroyed || !this.map) {
      return null;
    }
    try {
      const rect = this.containerEl.getBoundingClientRect();
      const localX = x - rect.left;
      const localY = y - rect.top;
      if (this.projection === 'globe' && !this.isLocalPointOnGlobeSurface(localX, localY)) {
        if (this.canvasEl && this.isCoverMode) {
          this.canvasEl.style.cursor = 'default';
        }
        return null;
      }
      const lngLat = this.map.unproject([localX, localY]);
      if (!Number.isFinite(lngLat.lng) || !Number.isFinite(lngLat.lat)) {
        return null;
      }
      if (Math.abs(lngLat.lat) > 85.05) {
        return null;
      }
      if (this.canvasEl && this.isCoverMode) {
        this.canvasEl.style.cursor = 'grab';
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
      this.syncMarkersToMap(false);
      this.hemisphereDepth.updateNow();
      this.scheduleCollisionLayout();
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
    this.syncMarkersToMap(false);
    this.hemisphereDepth.updateNow();
    this.scheduleCollisionLayout();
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
    this.rebuildHierarchyAndReconcile();

    if (
      this.currentLocations.length > 0 &&
      this.selectedLocationId &&
      !this.currentLocations.some((loc) => loc.id === this.selectedLocationId)
    ) {
      this.selectedLocationId = null;
      this.callbacks.onLocationSelect?.(null);
      this.emitInteractionState();
    }

    this.emitRegionState();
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
    this.showTerrainLayer = snapshot.activeMapLayers.showTerrain ?? false;
    this.currentSelectedTripId = snapshot.selectedTripId;
    this.selectedLocationId = snapshot.selectedLocationId;
    this.regionCameraStack.length = 0;
    this.previousOffsets.clear();
    this.previousHiddenIds.clear();
    this.regionNavState = this.selectedLocationId
      ? resolveTargetNavStateForLocation(
          this.hierarchyIndex,
          this.selectedLocationId
        )
      : createWorldNavState();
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
    this.emitRegionState();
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
    const targetState = resolveTargetNavStateForLocation(
      this.hierarchyIndex,
      locationId
    );
    if (!isSameNavState(targetState, this.regionNavState)) {
      const snapshot = this.captureRegionCameraSnapshot();
      const isCompact = this.isCompactViewport();
      if (snapshot) {
        this.regionCameraStack.push({
          fromState: this.regionNavState,
          snapshot,
          enteredAtZoom: snapshot.zoom,
          enterThresholdZoom: isCompact ? 2.65 : 3.6,
          exitThresholdZoom: isCompact ? 1.95 : 2.7,
        });
      }
      this.previousOffsets.clear();
      this.previousHiddenIds.clear();
      this.regionNavState = targetState;
      this.syncMarkersToMap(false);
      this.emitRegionState();
      this.publishRuntimeDiag();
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

    // 若当前处于子区域过滤态且该旅程包含跨区站点，先解除不兼容的区域过滤，避免旅程部分站点不可见
    if (this.regionNavState.mode !== 'WORLD') {
      const scoped = buildScopedRenderItemsForNavState(
        this.hierarchyIndex,
        this.regionNavState
      );
      const scopedSet = new Set(scoped.expectedLocationIds);
      const hasOutOfScopeStop = trip.stops.some(
        (stop) => !scopedSet.has(stop.locationId)
      );
      if (hasOutOfScopeStop) {
        this.returnToWorldPreservingCamera();
      }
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
    const rawTargetZoom =
      maxSpan > 60 ? 2.4 : maxSpan > 20 ? 3.3 : maxSpan > 6 ? 4.8 : 6.0;
    const targetZoom = this.isCompactViewport()
      ? Math.max(1.6, Number((rawTargetZoom - 0.65).toFixed(2)))
      : rawTargetZoom;

    this.boostExplorationTargetTiles(centerLng, centerLat, targetZoom);
    this.isProgrammaticRegionTransition = true;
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
    if (visible && !this.isCoverMode && !this.terrainAvailable) {
      this.scheduleDeferredTerrainInit();
    }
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
   * 全球视角复位（左上角「世界」/「← 返回世界」、左下角「地球」与左侧菜单共用）：
   * 解除区域过滤回到 WORLD，同时保持用户当前经纬度中心平滑拉远至全球观察视角 zoom: 2.55。
   */
  resetGlobeView(): void {
    if (this.destroyed || !this.map) {
      return;
    }
    this.returnToWorldPreservingCamera();
    const center = this.map.getCenter();
    const targetZoom = this.getGlobalResetZoom();
    const targetPitch = this.projection === 'globe' ? GLOBAL_RESET_VIEW.pitch : 0;
    const targetBearing = this.projection === 'globe' ? GLOBAL_RESET_VIEW.bearing : 0;
    const zoomDiff = Math.abs(this.map.getZoom() - targetZoom);
    const pitchDiff = Math.abs(this.map.getPitch() - targetPitch);
    const bearingDiff = Math.abs(
      (((this.map.getBearing() - targetBearing + 540) % 360) - 180)
    );

    if (
      zoomDiff <= CAMERA_ZOOM_EPSILON &&
      pitchDiff <= CAMERA_ANGLE_EPSILON &&
      bearingDiff <= CAMERA_ANGLE_EPSILON &&
      !this.isCameraAnimating &&
      !this.map.isMoving()
    ) {
      return;
    }

    this.isProgrammaticRegionTransition = true;
    this.runCameraTransition(
      {
        center: [center.lng, center.lat],
        zoom: targetZoom,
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
    if (this.coverReadinessDeadlineTimerId !== null) {
      clearTimeout(this.coverReadinessDeadlineTimerId);
      this.coverReadinessDeadlineTimerId = null;
    }
    if (this.diagTimerId !== null) {
      clearInterval(this.diagTimerId);
      this.diagTimerId = null;
    }
    this.coverReadinessCoordinator.dispose();
    this.coverDemandSessionId = null;
    this.explorationDemandSessionId = null;
    this.backgroundDemandSessionId = null;
    this.demandRegistry.clear();
    this.attemptEpochTracker.reset();
    this.preloadScheduler.destroy();
    this.prewarmController.destroy();
    this.hemisphereDepth.destroy();
    this.markerManager.destroy();
    this.previousOffsets.clear();
    this.previousHiddenIds.clear();
    this.clearAutoZoomTimer();
    this.regionCameraStack.length = 0;
    this.regionNavState = createWorldNavState();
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
    this.containerEl.removeEventListener('pointerdown', this.handleCoverSurfaceGuard, { capture: true });
    this.containerEl.removeEventListener('mousedown', this.handleCoverSurfaceGuard, { capture: true });
    this.containerEl.removeEventListener('touchstart', this.handleCoverSurfaceGuard, { capture: true });
    this.containerEl.removeEventListener('click', this.handleCoverSurfaceGuard, { capture: true });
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
      this.map.off('sourcedataloading', this.handleMapSourceDataLoading);
      this.map.off('sourcedata', this.handleMapSourceData);
      this.map.off('sourcedataabort', this.handleMapSourceDataAbort);
      this.map.off('error', this.handleMapError);
      this.map.off('movestart', this.handleMapMoveStart);
      this.map.off('move', this.handleMapMove);
      this.map.off('moveend', this.handleMapMoveEnd);
      this.map.off('zoomstart', this.handleMapZoomStart);
      this.map.off('zoomend', this.handleMapZoomEnd);
      this.map.off('click', this.handleMapClick);
      this.map.off('dragstart', this.handleUserInteraction);
      this.map.off('mousedown', this.handlePointerDown);
      this.map.off('touchstart', this.handleUserInteraction);
      this.map.off('dragend', this.handleUserInteractionEnd);
      this.map.off('mouseup', this.handleUserInteractionEnd);
      this.map.off('touchend', this.handleUserInteractionEnd);
      this.map.off('wheel', this.handleWheelInteraction);
      this.map.remove();
      this.map = null;
    }

    if (this.protocolAcquired) {
      releaseInstantSatProtocol({
        retainCache: shouldRetainInstantSatSessionCache(),
      });
      this.protocolAcquired = false;
    }
    if (this.cloudsProtocolAcquired) {
      releaseCloudsProtocol();
      this.cloudsProtocolAcquired = false;
    }
  }
}
