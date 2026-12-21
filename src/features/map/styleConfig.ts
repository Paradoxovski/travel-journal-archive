import type {
  LightSpecification,
  SkySpecification,
  StyleSpecification,
} from 'maplibre-gl';
import type { MapCameraView } from '../../types/map';
import { CLOUDS_TILE_URL_TEMPLATE } from './cloudsProtocol';
import { INSTANT_SAT_TILE_URL_TEMPLATE } from './instantSatProtocol';

/** 封面态初始 3D 全球基础视角（实际构图由 getCoverCameraPose 结合视口高度动态计算原生 padding.top） */
export const COVER_GLOBE_VIEW: MapCameraView = {
  center: [96, 26],
  zoom: 3.82,
  pitch: 52,
  bearing: 0,
};

export interface CoverCameraPose extends MapCameraView {
  padding: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
}

/**
 * 计算「巨大地球从宇宙深处屏幕下方升起」的封面原生相机姿态
 * - 全程使用 MapLibre 原生 padding.top + 大 zoom + pitch，绝不使用 CSS 偏移，保证拖拽/点击/经纬度准星零偏移
 * - 首次进入、刷新与从探索态返回封面统一调用本函数，确保构图 100% 一致
 */
export function computeCoverCameraPose(
  viewportHeight: number,
  isMobile: boolean,
  centerLngLat: [number, number] = COVER_GLOBE_VIEW.center
): CoverCameraPose {
  const safeH = Math.max(480, Math.round(viewportHeight || 900));
  return {
    center: centerLngLat,
    zoom: isMobile ? 2.82 : 3.82,
    pitch: isMobile ? 48 : 52,
    bearing: 0,
    padding: {
      top: Math.round(safeH * (isMobile ? 0.58 : 0.62)),
      bottom: 0,
      left: 0,
      right: 0,
    },
  };
}

/** 探索态零内边距常量（确保探索界面恢复标准地球构图） */
export const ZERO_CAMERA_PADDING = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
} as const;

/** 档案馆默认立体观察视角（继承 V3.1.7 调试参数 pitch: 36, bearing: -10） */
export const DEFAULT_GLOBE_VIEW: MapCameraView = {
  center: [104, 32],
  zoom: 2.55,
  pitch: 36,
  bearing: -10,
};

/** 全球视角复位参数：以当前经纬度中心为基础平滑拉远至 zoom: 2.55 并保留立体斜角 */
export const GLOBAL_RESET_VIEW = {
  zoom: 2.55,
  pitch: 36,
  bearing: -10,
} as const;

/** 缩放边界限制 */
export const MAP_ZOOM_LIMITS = {
  minZoom: 1.35,
  maxZoom: 17.5,
} as const;

/** 地图数据源 ID 常量 */
export const MAP_SOURCE_IDS = {
  satellite: 'esri-satellite',
  clouds: 'procedural-clouds',
  roads: 'esri-roads',
  labels: 'esri-labels',
  route: 'trip-routes',
} as const;

/** 地图图层 ID 常量：供 MapController 安全切换 visibility，避免硬编码魔法字符串 */
export const MAP_LAYER_IDS = {
  satellite: 'satellite-layer',
  clouds: 'clouds-layer',
  roads: 'roads-layer',
  labels: 'labels-layer',
  route: 'route-line',
} as const;

/** 地球主光照配置：从视口右上角（方位角 52°）宽广柔和斜照，扩大受光覆盖范围 */
export const GLOBE_LIGHT_SPEC: LightSpecification = {
  anchor: 'viewport',
  position: [1.5, 52, 42],
  color: '#f3f7ff',
  intensity: 0.68,
};

/** 封面与档案馆统一的大气辉光配置（更大范围、更柔和通透的蓝色大气边缘与深空融合） */
export const GLOBE_SKY_SPEC: SkySpecification = {
  'sky-color': '#000000',
  'horizon-color': '#2570c8',
  'fog-color': '#040a18',
  'sky-horizon-blend': 0.34,
  'atmosphere-blend': [
    'interpolate',
    ['linear'],
    ['zoom'],
    0,
    0.78,
    4.8,
    0.58,
    7.2,
    0,
  ],
};

/** 集中声明底图版权归属文本，便于后续 UI 展示或替换为合规源 */
export const BASEMAP_ATTRIBUTION_SUMMARY = 'Imagery © Esri, Earthstar Geographics';

const ESRI_ROADS_TILES: string[] = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
];

const ESRI_LABELS_TILES: string[] = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
];

/** 构建 3D 卫星地球样式（卫星源接入 instant-sat://，云层接入程序化 clouds://） */
export function createGlobeStyle(options?: {
  enableCloudsSource?: boolean;
}): StyleSpecification {
  const enableClouds = options?.enableCloudsSource !== false;

  const sources: StyleSpecification['sources'] = {
    [MAP_SOURCE_IDS.satellite]: {
      type: 'raster',
      tiles: [INSTANT_SAT_TILE_URL_TEMPLATE],
      tileSize: 256,
      maxzoom: 18,
      attribution: BASEMAP_ATTRIBUTION_SUMMARY,
    },
    [MAP_SOURCE_IDS.roads]: {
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
  };

  if (enableClouds) {
    sources[MAP_SOURCE_IDS.clouds] = {
      type: 'raster',
      tiles: [CLOUDS_TILE_URL_TEMPLATE],
      tileSize: 256,
      maxzoom: 3,
    };
  }

  const layers: StyleSpecification['layers'] = [
    {
      id: MAP_LAYER_IDS.satellite,
      type: 'raster',
      source: MAP_SOURCE_IDS.satellite,
      paint: {
        'raster-brightness-min': 0.01,
        'raster-brightness-max': 0.94,
        'raster-contrast': 0.1,
        'raster-saturation': 0.02,
        'raster-fade-duration': 120,
      },
    },
  ];

  if (enableClouds) {
    layers.push({
      id: MAP_LAYER_IDS.clouds,
      type: 'raster',
      source: MAP_SOURCE_IDS.clouds,
      paint: {
        'raster-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          0,
          0.66,
          4.2,
          0.52,
          6.2,
          0,
        ],
        'raster-fade-duration': 180,
      },
    });
  }

  layers.push(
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
        'raster-opacity': 0.9,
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
    }
  );

  return {
    version: 8,
    projection: { type: 'globe' },
    sky: GLOBE_SKY_SPEC,
    light: GLOBE_LIGHT_SPEC,
    sources,
    layers,
  };
}
