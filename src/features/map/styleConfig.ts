import type { SkySpecification, StyleSpecification } from 'maplibre-gl';
import type { MapCameraView } from '../../types/map';
import { CLOUDS_TILE_URL_TEMPLATE } from './cloudsProtocol';
import { INSTANT_SAT_TILE_URL_TEMPLATE } from './instantSatProtocol';

/** 封面态初始 3D 全球视角（优雅展示东亚与欧亚大陆轮廓，支持自由拖拽） */
export const COVER_GLOBE_VIEW: MapCameraView = {
  center: [104, 28],
  zoom: 2.05,
  pitch: 14,
  bearing: 0,
};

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

/** 封面与档案馆统一的大气辉光配置（消除切换时的亮度跳变与光晕断层） */
export const GLOBE_SKY_SPEC: SkySpecification = {
  'sky-color': '#000000',
  'horizon-color': '#184b88',
  'fog-color': '#030814',
  'sky-horizon-blend': 0.22,
  'atmosphere-blend': [
    'interpolate',
    ['linear'],
    ['zoom'],
    0,
    0.58,
    4.8,
    0.38,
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
    sources,
    layers,
  };
}
