import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { TripWithStops } from '../../types/domain';
import { MAP_LAYER_IDS, MAP_SOURCE_IDS } from './styleConfig';

/**
 * 旅程轨迹 GeoJSON LineString 要素（兼容 RFC 7946，避免依赖全局 GeoJSON 命名空间）
 */
export interface RouteLineFeature {
  type: 'Feature';
  properties: {
    tripId: string;
    title: string;
  };
  geometry: {
    type: 'LineString';
    coordinates: Array<[number, number]>;
  };
}

/**
 * 旅程轨迹 GeoJSON FeatureCollection 结构
 */
export interface RouteLineFeatureCollection {
  type: 'FeatureCollection';
  features: RouteLineFeature[];
}

/**
 * 将已发布旅程的有序站点动态转换为 GeoJSON LineString 集合
 * 仅保留 >= 2 个站点的旅程；支持包含尚无已发布手记的途经站点坐标
 */
export function buildTripRoutesGeoJSON(
  trips: readonly TripWithStops[],
  selectedTripId?: string | null
): RouteLineFeatureCollection {
  const targetTrips = selectedTripId
    ? trips.filter((trip) => trip.id === selectedTripId)
    : trips;

  const features: RouteLineFeature[] = [];

  for (const trip of targetTrips) {
    const orderedStops = trip.stops
      .slice()
      .sort((a, b) => a.stopOrder - b.stopOrder);

    if (orderedStops.length < 2) {
      continue;
    }

    features.push({
      type: 'Feature',
      properties: {
        tripId: trip.id,
        title: trip.title,
      },
      geometry: {
        type: 'LineString',
        coordinates: orderedStops.map((stop) => [stop.lng, stop.lat]),
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * 原地更新旅程轨迹 GeoJSON 数据源与图层显隐，绝不重建 MapLibre 样式
 */
export function syncRouteLayer(
  map: MapLibreMap,
  trips: readonly TripWithStops[],
  selectedTripId: string | null,
  visible: boolean
): void {
  const source = map.getSource(MAP_SOURCE_IDS.route) as GeoJSONSource | undefined;
  if (source && typeof source.setData === 'function') {
    source.setData(buildTripRoutesGeoJSON(trips, selectedTripId));
  }

  if (map.getLayer(MAP_LAYER_IDS.route)) {
    map.setLayoutProperty(
      MAP_LAYER_IDS.route,
      'visibility',
      visible ? 'visible' : 'none'
    );
  }
}
