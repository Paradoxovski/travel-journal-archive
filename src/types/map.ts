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

/** MapCanvas 通过 ref 向页面暴露的命令式控制接口 */
export interface MapCanvasHandle {
  zoomIn(): void;
  zoomOut(): void;
  resetGlobeView(): void;
}
