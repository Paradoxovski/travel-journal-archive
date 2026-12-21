import type { Map as MapLibreMap } from 'maplibre-gl';

/** 公开开放数据 Terrarium DEM 源（AWS Open Data Elevation Tiles，免密钥、实测直连可用） */
const AWS_TERRARIUM_TILES = [
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
];
const AWS_TERRARIUM_PROBE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/2/2/1.png';

export const TERRAIN_SOURCE_ID = 'archive-terrain-dem';
export const HILLSHADE_SOURCE_ID = 'archive-hillshade-dem';
export const HILLSHADE_LAYER_ID = 'hillshade-layer';

/** DEM 启动 3D 地形起伏的缩放阈值（远景保持平滑球面与高帧率，中近景浮现山脉起伏） */
const TERRAIN_ENABLE_MIN_ZOOM = 4.2;
const PROBE_TIMEOUT_MS = 3800;

export interface TerrainProbeResult {
  available: boolean;
  provider: 'aws-terrarium' | 'none';
}

let cachedProbePromise: Promise<TerrainProbeResult> | null = null;

/** 非阻塞探测公开 DEM 瓦片可用性（会话内缓存结果，失败或超时自动静默降级） */
export function probePublicDemAvailability(): Promise<TerrainProbeResult> {
  if (cachedProbePromise) {
    return cachedProbePromise;
  }

  cachedProbePromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(AWS_TERRARIUM_PROBE_URL, {
        method: 'GET',
        signal: controller.signal,
        mode: 'cors',
      });
      if (res.ok) {
        return { available: true, provider: 'aws-terrarium' as const };
      }
      return { available: false, provider: 'none' as const };
    } catch {
      return { available: false, provider: 'none' as const };
    } finally {
      clearTimeout(timer);
    }
  })();

  return cachedProbePromise;
}

/** 将 DEM 源与 Hillshade 山体阴影层安全挂载到已加载的 MapLibre 样式中 */
export function ensureTerrainLayersMounted(
  map: MapLibreMap,
  visible: boolean,
  beforeLayerId?: string
): boolean {
  try {
    if (!map.getSource(TERRAIN_SOURCE_ID)) {
      map.addSource(TERRAIN_SOURCE_ID, {
        type: 'raster-dem',
        tiles: AWS_TERRARIUM_TILES,
        tileSize: 256,
        maxzoom: 14,
        encoding: 'terrarium',
        attribution: 'Terrain © Mapzen / AWS Open Data',
      });
    }
    if (!map.getSource(HILLSHADE_SOURCE_ID)) {
      map.addSource(HILLSHADE_SOURCE_ID, {
        type: 'raster-dem',
        tiles: AWS_TERRARIUM_TILES,
        tileSize: 256,
        maxzoom: 14,
        encoding: 'terrarium',
      });
    }
    if (!map.getLayer(HILLSHADE_LAYER_ID)) {
      const insertBefore =
        beforeLayerId && map.getLayer(beforeLayerId) ? beforeLayerId : undefined;
      map.addLayer(
        {
          id: HILLSHADE_LAYER_ID,
          type: 'hillshade',
          source: HILLSHADE_SOURCE_ID,
          minzoom: 3.6,
          layout: {
            visibility: visible ? 'visible' : 'none',
          },
          paint: {
            'hillshade-exaggeration': [
              'interpolate',
              ['linear'],
              ['zoom'],
              3.6,
              0,
              5.4,
              0.26,
            ],
            'hillshade-shadow-color': '#050b18',
            'hillshade-highlight-color': '#ffffff',
            'hillshade-accent-color': '#183052',
            'hillshade-illumination-direction': 315,
          },
        },
        insertBefore
      );
    }
    return true;
  } catch {
    return false;
  }
}

/** 按当前缩放级别、开关状态与投影安全同步 3D Terrain 与山体阴影可见性 */
export function syncTerrainState(
  map: MapLibreMap,
  options: {
    available: boolean;
    enabled: boolean;
    zoom: number;
  }
): void {
  try {
    if (map.getLayer(HILLSHADE_LAYER_ID)) {
      map.setLayoutProperty(
        HILLSHADE_LAYER_ID,
        'visibility',
        options.available && options.enabled ? 'visible' : 'none'
      );
    }

    const shouldEnable3dTerrain =
      options.available &&
      options.enabled &&
      options.zoom >= TERRAIN_ENABLE_MIN_ZOOM &&
      Boolean(map.getSource(TERRAIN_SOURCE_ID));

    const currentTerrain = map.getTerrain();
    if (shouldEnable3dTerrain && !currentTerrain) {
      map.setTerrain({
        source: TERRAIN_SOURCE_ID,
        exaggeration: 1.25,
      });
    } else if (!shouldEnable3dTerrain && currentTerrain) {
      map.setTerrain(null);
    }
  } catch {
    // 非关键增强：任何渲染器限制均静默降级，绝不中断主地图交互
    try {
      if (map.getTerrain()) {
        map.setTerrain(null);
      }
    } catch {
      // 忽略二次清理异常
    }
  }
}
