import type {
  LightSpecification,
  SkySpecification,
  StyleSpecification,
} from 'maplibre-gl';
import type { MapCameraView } from '../../types/map';
import { CLOUDS_TILE_URL_TEMPLATE } from './cloudsProtocol';
import { INSTANT_SAT_TILE_URL_TEMPLATE } from './instantSatProtocol';

/**
 * 封面态初始 3D 全球基础视角：首页加载结束后的下方地球正对中东（阿拉伯半岛—两河流域）。
 * 实际构图由 computeCoverCameraPose 结合视口高度动态计算原生 padding.top。
 */
export const COVER_GLOBE_VIEW: MapCameraView = {
  center: [42, 30],
  zoom: 3.75,
  pitch: 50,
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
 * 严格对齐 v3_2_2.html 的封面原生相机姿态：巨大地球从屏幕下方升起，上方留出深邃纯黑动态星空
 */
export function computeCoverCameraPose(
  viewportHeight: number,
  isMobile: boolean,
  centerLngLat: [number, number] = COVER_GLOBE_VIEW.center
): CoverCameraPose {
  const safeH = Math.max(480, Math.round(viewportHeight || 900));
  return {
    center: centerLngLat,
    zoom: isMobile ? 3.15 : 3.75,
    pitch: 50,
    bearing: 0,
    padding: {
      top: Math.round(safeH * (isMobile ? 0.48 : 0.66)),
      bottom: 0,
      left: 0,
      right: 0,
    },
  };
}

/** 探索态零内边距常量 */
export const ZERO_CAMERA_PADDING = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
} as const;

/** 档案馆默认立体观察视角：中心与封面开局对齐中东，姿态保留 pitch: 36, bearing: -10 */
export const DEFAULT_GLOBE_VIEW: MapCameraView = {
  center: [42, 30],
  zoom: 2.55,
  pitch: 36,
  bearing: -10,
};

/** 全球视角复位参数：以当前经纬度中心为基础平滑拉远至 zoom: 2.55 并保留立体斜角（桌面端保持不变） */
export const GLOBAL_RESET_VIEW = {
  zoom: 2.55,
  pitch: 36,
  bearing: -10,
} as const;

/** 移动端窄屏（<= 768px）专属全球观察缩放倍率：使整颗立体地球与主要大洲完整收进竖屏 */
export const MOBILE_GLOBAL_RESET_ZOOM = 1.65;

/** 缩放边界限制（收束至 Z12.5，避免拉近时触发 Esri 高层级慢瓦片风暴导致卡顿） */
export const MAP_ZOOM_LIMITS = {
  minZoom: 1.25,
  maxZoom: 12.5,
} as const;

/** 地图数据源 ID 常量 */
export const MAP_SOURCE_IDS = {
  satelliteBase: 'esri-satellite-base',
  satellite: 'esri-satellite',
  clouds: 'procedural-clouds',
  roads: 'esri-roads',
  labels: 'esri-labels',
  route: 'trip-routes',
} as const;

/** 地图图层 ID 常量 */
export const MAP_LAYER_IDS = {
  satelliteBase: 'satellite-base-layer',
  satellite: 'satellite-layer',
  clouds: 'clouds-layer',
  roads: 'roads-layer',
  labels: 'labels-layer',
  route: 'route-line',
} as const;

/**
 * 地球光照配置：自然清亮柔和日光
 */
export const GLOBE_LIGHT_SPEC: LightSpecification = {
  anchor: 'viewport',
  position: [1.5, 45, 52],
  color: '#ffffff',
  intensity: 0.55,
};

/**
 * 校准 MapLibre 5.24.2 球面大气浓度：
 * 保持纯黑太空背景与清澈明亮的瑞利天蓝边缘，大幅降低覆盖球面的暗雾，让地球通透鲜亮
 */
export const GLOBE_SKY_SPEC: SkySpecification = {
  'sky-color': '#000000',
  'horizon-color': '#2b6cb8',
  'fog-color': '#071426',
  'sky-horizon-blend': 0.22,
  'atmosphere-blend': [
    'interpolate',
    ['linear'],
    ['zoom'],
    0,
    0.32,
    4.8,
    0.18,
    7.2,
    0,
  ],
};

export const BASEMAP_ATTRIBUTION_SUMMARY = 'Imagery © Esri, Earthstar Geographics';

const ESRI_ROADS_TILES: string[] = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
];

const ESRI_LABELS_TILES: string[] = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
];

/** 构建写实 3D 卫星地球样式（完全对齐 v3_2_2.html 色彩、云层、大气与高性能层级上限） */
export function createGlobeStyle(options?: {
  enableCloudsSource?: boolean;
}): StyleSpecification {
  const enableClouds = options?.enableCloudsSource !== false;

  const sources: StyleSpecification['sources'] = {
    // 常驻全球 Z0–Z2 低层级同源卫星垫底层（共 21 张，100% 复用 instant-sat:// 缓存）：
    // 在任意缩放/快速旋转下保持 GPU 显存全球底图连续，根除高层级瓦片尚未返回时露出纯黑方块
    [MAP_SOURCE_IDS.satelliteBase]: {
      type: 'raster',
      tiles: [INSTANT_SAT_TILE_URL_TEMPLATE],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 2,
      attribution: BASEMAP_ATTRIBUTION_SUMMARY,
    },
    // 主卫星影像层保持完整分辨率与原层级范围不变，到位后无缝覆盖在垫底层之上
    [MAP_SOURCE_IDS.satellite]: {
      type: 'raster',
      tiles: [INSTANT_SAT_TILE_URL_TEMPLATE],
      tileSize: 256,
      maxzoom: 11,
      attribution: BASEMAP_ATTRIBUTION_SUMMARY,
    },
    [MAP_SOURCE_IDS.roads]: {
      type: 'raster',
      tiles: ESRI_ROADS_TILES,
      tileSize: 256,
      minzoom: 9,
      maxzoom: 11,
      attribution: '© Esri',
    },
    [MAP_SOURCE_IDS.labels]: {
      type: 'raster',
      tiles: ESRI_LABELS_TILES,
      tileSize: 256,
      maxzoom: 11,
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
      id: MAP_LAYER_IDS.satelliteBase,
      type: 'raster',
      source: MAP_SOURCE_IDS.satelliteBase,
      paint: {
        'raster-brightness-min': 0.03,
        'raster-brightness-max': 1.0,
        'raster-contrast': 0.08,
        'raster-saturation': 0.1,
        'raster-fade-duration': 0,
      },
    },
    {
      id: MAP_LAYER_IDS.satellite,
      type: 'raster',
      source: MAP_SOURCE_IDS.satellite,
      paint: {
        'raster-brightness-min': 0.03,
        'raster-brightness-max': 1.0,
        'raster-contrast': 0.08,
        'raster-saturation': 0.1,
        'raster-fade-duration': 60,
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
          0.74,
          4.2,
          0.6,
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
        'raster-opacity': 0.85,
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
        'line-color': '#edf2fa',
        'line-width': 2.0,
        'line-opacity': 0.8,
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
