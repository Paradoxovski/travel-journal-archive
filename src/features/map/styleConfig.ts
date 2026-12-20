import type { SkySpecification, StyleSpecification } from 'maplibre-gl';
import type { MapCameraView } from '../../types/map';
import { INSTANT_SAT_TILE_URL_TEMPLATE } from './instantSatProtocol';

/** 默认 3D 全球初始视角（对齐 HTML 样板验证参数） */
export const DEFAULT_GLOBE_VIEW: MapCameraView = {
  center: [95, 36],
  zoom: 2.15,
  pitch: 12,
  bearing: 0,
};

/** 缩放边界限制 */
export const MAP_ZOOM_LIMITS = {
  minZoom: 1.2,
  maxZoom: 17.5,
} as const;

/** 地图数据源 ID 常量 */
export const MAP_SOURCE_IDS = {
  satellite: 'esri-satellite',
  roads: 'esri-roads',
  labels: 'esri-labels',
  route: 'trip-routes',
} as const;

/** 地图图层 ID 常量：供 MapController 安全切换 visibility，避免硬编码魔法字符串 */
export const MAP_LAYER_IDS = {
  satellite: 'satellite-layer',
  roads: 'roads-layer',
  labels: 'labels-layer',
  route: 'route-line',
} as const;

/** Globe 大气层样式配置（低缩放显示大气晕染，放大后平滑褪去） */
export const GLOBE_SKY_SPEC: SkySpecification = {
  'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
};

/** 集中声明底图版权归属文本，便于后续 UI 展示或替换为合规源 */
export const BASEMAP_ATTRIBUTION_SUMMARY = 'Imagery © Esri, Earthstar Geographics';

/**
 * Esri 在线路网与边界地名瓦片源（复核自 travel_archive_globe_v1.1.1_demo.html）
 * 卫星底图经 instant-sat://{z}/{x}/{y} 自定义协议层统一调度（支持 Z0–Z2 静态接入与 Z3–Z18 双上限缓存）
 * 注意：严禁在生产代码中内联大批 Base64 瓦片或下载打包未经许可的 Esri 瓦片
 */
const ESRI_ROADS_TILES: string[] = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
];

const ESRI_LABELS_TILES: string[] = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
];

/** 构建 3D 卫星地球样式（卫星源接入标准 XYZ instant-sat:// 协议） */
export function createGlobeStyle(): StyleSpecification {
  return {
    version: 8,
    projection: { type: 'globe' },
    sky: GLOBE_SKY_SPEC,
    sources: {
      'esri-satellite': {
        type: 'raster',
        tiles: [INSTANT_SAT_TILE_URL_TEMPLATE],
        tileSize: 256,
        maxzoom: 18,
        attribution: BASEMAP_ATTRIBUTION_SUMMARY,
      },
      'esri-roads': {
        type: 'raster',
        tiles: ESRI_ROADS_TILES,
        tileSize: 256,
        minzoom: 9,
        maxzoom: 18,
        attribution: '© Esri',
      },
      [MAP_SOURCE_IDS.labels]: {
        type: 'raster',
        tiles: ESRI_LABELS_TILES,
        tileSize: 256,
        maxzoom: 18,
        attribution: '© Esri',
      },
      [MAP_SOURCE_IDS.route]: {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
      },
    },
    layers: [
      {
        id: MAP_LAYER_IDS.satellite,
        type: 'raster',
        source: MAP_SOURCE_IDS.satellite,
        paint: {
          'raster-brightness-max': 0.92,
          'raster-contrast': 0.08,
          'raster-saturation': -0.08,
          'raster-fade-duration': 60,
        },
      },
      {
        id: MAP_LAYER_IDS.roads,
        type: 'raster',
        source: MAP_SOURCE_IDS.roads,
        minzoom: 9,
        paint: {
          'raster-opacity': 0.88,
          'raster-fade-duration': 60,
        },
      },
      {
        id: MAP_LAYER_IDS.labels,
        type: 'raster',
        source: MAP_SOURCE_IDS.labels,
        paint: {
          'raster-opacity': 0.92,
          'raster-fade-duration': 60,
        },
      },
      {
        id: MAP_LAYER_IDS.route,
        type: 'line',
        source: MAP_SOURCE_IDS.route,
        paint: {
          'line-color': '#f5d487',
          'line-width': 2.4,
          'line-opacity': 0.88,
          'line-dasharray': [3, 3],
        },
      },
    ],
  };
}
