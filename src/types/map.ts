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

/** 地图投影类型（Globe 3D 球体 / Mercator 2D 平面） */
export type MapProjectionType = 'globe' | 'mercator';

/** 基础地图图层显隐状态（后续任务将按需扩展照片挂卡与旅程轨迹） */
export interface MapLayerVisibility {
  /** 是否显示路网与地名标注（roads-layer + labels-layer） */
  showHybrid: boolean;
}

/** 地图基础交互状态快照（由 MapController 同步至展示层） */
export interface MapInteractionState {
  projection: MapProjectionType;
  isAutoRotateEnabled: boolean;
  reducedMotion: boolean;
  layers: MapLayerVisibility;
}

/** MapCanvas 通过 ref 向页面暴露的命令式控制接口 */
export interface MapCanvasHandle {
  zoomIn(): void;
  zoomOut(): void;
  resetGlobeView(): void;
  setProjection(projection: MapProjectionType): void;
  setAutoRotate(enabled: boolean): void;
  setHybridLayerVisible(visible: boolean): void;
  prewarmAt(lng: number, lat: number): void;
  cancelPrewarm(): void;
}
