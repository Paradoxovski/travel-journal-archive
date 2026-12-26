import type { TripWithStops } from './domain';
import type { MapBrowsingSnapshot } from './snapshot';

/* 地图模块对外暴露的纯 TypeScript 契约（禁止在此文件引入 maplibre-gl） */

/** WGS-84 相机视角参数 */
export interface MapCameraView {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

/** 地图实例生命周期状态 */
export type MapLifecycleStatus =
  | 'initializing'
  | 'ready'
  | 'webgl-unavailable'
  | 'error';

/** 非致命瓦片加载告警信息 */
export interface MapTileErrorInfo {
  sourceId?: string;
  message: string;
}

/** 进场阶段地图底图与球面云层预加载进度快照 */
export type CoverReadinessTerminalReason = 'ready' | 'timeout-fallback';

export interface MapPreloadProgress {
  progress: number;
  stage: string;
  ready: boolean;
  /** Phase 2 真实就绪协调器终态原因（可选，向后兼容） */
  terminalReason?: CoverReadinessTerminalReason;
  /** 当前封面就绪会话代际号（可选，用于诊断与隔离） */
  generation?: number;
}

/** 地图投影类型（Globe 3D 球体 / Mercator 2D 平面） */
export type MapProjectionType = 'globe' | 'mercator';

/** 地图图层显隐状态 */
export interface MapLayerVisibility {
  /** 是否显示球面照片挂卡（false 时切换为极简点模式） */
  showPhotos: boolean;
  /** 是否显示路网与地名标注（roads-layer + labels-layer） */
  showHybrid: boolean;
  /** 是否显示旅程轨迹虚线（route-line） */
  showRoute: boolean;
  /** 是否显示程序化球面云层（clouds-layer） */
  showClouds: boolean;
  /** 是否显示 3D DEM 地形与山体阴影（非阻塞增强，不可用时自动降级） */
  showTerrain: boolean;
}

/** 相机运动轻量快照（供星空视差与遥测读数复用） */
export interface MapCameraTelemetry {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

/** 屏幕矩形（供通用挂卡避让引擎检测左右面板与 HUD 遮挡） */
export interface ScreenObstacleRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 行政区域导航四态模式 */
export type MapRegionNavMode =
  | 'WORLD'
  | 'CHINA_OVERVIEW'
  | 'PROVINCE_DETAIL'
  | 'REGION_DETAIL';

/** 行政归属与地理坐标冲突诊断项（只读诊断，不覆盖数据库归属与原始坐标） */
export interface MapGeoConflictSummary {
  locationId: string;
  locationName: string;
  databaseCountryIso: string;
  coordinateCountryIso: string;
  lng: number;
  lat: number;
}

/** 行政区域导航面包屑项（纯展示结构，绝不替代真实地点 ID） */
export interface MapRegionBreadcrumbItem {
  id: string;
  level: 'world' | 'country' | 'province';
  label: string;
  locationCount: number;
}

/** 行政区域逐级探索导航状态快照 */
export interface MapRegionNavigationState {
  mode: MapRegionNavMode;
  activeRegionId: string | null;
  activeLevel: 'world' | 'country' | 'province';
  breadcrumb: MapRegionBreadcrumbItem[];
  canGoBack: boolean;
  backLabel: string | null;
}

/** 地图基础交互状态快照（由 MapController 同步至展示层） */
export interface MapInteractionState {
  projection: MapProjectionType;
  isAutoRotateEnabled: boolean;
  reducedMotion: boolean;
  selectedLocationId: string | null;
  layers: MapLayerVisibility;
  terrainAvailable: boolean;
  cloudsAvailable: boolean;
  zoom: number;
}

/** MapCanvas 通过 ref 向页面暴露的命令式控制接口 */
export interface MapCanvasHandle {
  zoomIn(): void;
  zoomOut(): void;
  resetGlobeView(): void;
  setProjection(projection: MapProjectionType): void;
  setAutoRotate(enabled: boolean): void;
  setPhotosVisible(visible: boolean): void;
  setHybridLayerVisible(visible: boolean): void;
  setRouteVisible(visible: boolean): void;
  setCloudsVisible(visible: boolean): void;
  setTerrainVisible(visible: boolean): void;
  setCoverMode(isCover: boolean): void;
  setIntroActive(active: boolean): void;
  enterArchiveFromCover(targetLngLat?: [number, number] | null): void;
  returnToCoverView(): void;
  selectLocation(locationId: string | null): void;
  focusLocationById(
    locationId: string,
    options?: { revealPulse?: boolean }
  ): boolean;
  navigateToRegion(regionId: string | null): void;
  returnToWorldPreservingCamera(): void;
  stepBackRegion(): void;
  getGeoConflicts(): readonly MapGeoConflictSummary[];
  flyToTrip(trip: TripWithStops | null): void;
  setObstacleRects(rects: readonly ScreenObstacleRect[]): void;
  projectScreenToLngLat(x: number, y: number): [number, number] | null;
  captureCameraView(): MapCameraView | null;
  restoreSnapshot(snapshot: MapBrowsingSnapshot): boolean;
  prewarmAt(lng: number, lat: number): void;
  cancelPrewarm(): void;
  scheduleLowPriorityImages(urls: readonly string[]): void;
}
