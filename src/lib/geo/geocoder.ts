/**
 * 合规公开地理编码检索服务（用于管理员地点管理中文地名搜索自动定位）
 * - 主源：Photon (photon.komoot.io，基于 OpenStreetMap 开放数据，免密钥、直连可用)
 * - 备源：Nominatim (nominatim.openstreetmap.org)
 * - 内置内存缓存、AbortSignal 取消、8 秒超时与清晰错误回退，绝不作为地点创建单点依赖
 */

export interface GeocodingCandidate {
  id: string;
  name: string;
  displayLabel: string;
  country: string;
  region: string | null;
  lng: number;
  lat: number;
  provider: 'photon' | 'nominatim';
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    city?: string;
    state?: string;
    county?: string;
    country?: string;
    street?: string;
  };
}

interface NominatimItem {
  place_id?: number;
  display_name?: string;
  name?: string;
  lon?: string;
  lat?: string;
  address?: {
    country?: string;
    state?: string;
    city?: string;
    province?: string;
    region?: string;
  };
}

const CACHE_LIMIT = 40;
const geocodeCache = new Map<string, GeocodingCandidate[]>();

function writeCache(key: string, results: GeocodingCandidate[]): void {
  geocodeCache.set(key, results);
  while (geocodeCache.size > CACHE_LIMIT) {
    const oldest = geocodeCache.keys().next().value;
    if (oldest !== undefined) {
      geocodeCache.delete(oldest);
    } else {
      break;
    }
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  signal?: AbortSignal,
  timeoutMs = 8000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort, { once: true });

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}

async function searchPhoton(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingCandidate[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=6`;
  const data = await fetchJsonWithTimeout<{ features?: PhotonFeature[] }>(url, signal);
  const features = Array.isArray(data.features) ? data.features : [];

  const results: GeocodingCandidate[] = [];
  for (let i = 0; i < features.length; i += 1) {
    const feat = features[i];
    const coords = feat.geometry?.coordinates;
    const props = feat.properties;
    if (
      !coords ||
      coords.length < 2 ||
      !Number.isFinite(coords[0]) ||
      !Number.isFinite(coords[1])
    ) {
      continue;
    }
    const name = props?.name?.trim() || props?.city?.trim() || query;
    const country = props?.country?.trim() || '';
    const region = props?.state?.trim() || props?.city?.trim() || props?.county?.trim() || null;
    const displayLabel = [name, region && region !== name ? region : null, country]
      .filter(Boolean)
      .join(' · ');

    results.push({
      id: `photon-${props?.osm_id ?? i}-${coords[0].toFixed(4)}`,
      name,
      displayLabel: displayLabel || name,
      country,
      region: region && region !== name ? region : null,
      lng: Number(coords[0].toFixed(5)),
      lat: Number(coords[1].toFixed(5)),
      provider: 'photon',
    });
  }
  return results;
}

async function searchNominatim(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingCandidate[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&accept-language=zh-CN,zh,en&limit=6&q=${encodeURIComponent(
    query
  )}`;
  const rows = await fetchJsonWithTimeout<NominatimItem[]>(url, signal);
  if (!Array.isArray(rows)) {
    return [];
  }

  const results: GeocodingCandidate[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const lng = Number(row.lon);
    const lat = Number(row.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      continue;
    }
    const name =
      row.name?.trim() ||
      row.display_name?.split(',')[0]?.trim() ||
      query;
    const country = row.address?.country?.trim() || '';
    const region =
      row.address?.state?.trim() ||
      row.address?.province?.trim() ||
      row.address?.city?.trim() ||
      row.address?.region?.trim() ||
      null;

    results.push({
      id: `nom-${row.place_id ?? i}`,
      name,
      displayLabel: row.display_name?.trim() || [name, region, country].filter(Boolean).join(' · '),
      country,
      region: region && region !== name ? region : null,
      lng: Number(lng.toFixed(5)),
      lat: Number(lat.toFixed(5)),
      provider: 'nominatim',
    });
  }
  return results;
}

/**
 * 搜索地名候选（优先使用 Photon，若无结果或超时自动回退 Nominatim）
 */
export async function searchPlacesByName(
  rawQuery: string,
  signal?: AbortSignal
): Promise<GeocodingCandidate[]> {
  const query = rawQuery.trim();
  if (query.length < 1) {
    return [];
  }
  const cacheKey = query.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  // 对纯中文地名优先 Nominatim（中文行政区划字段更全），失败或超时回退 Photon
  const hasCjk = /[\u4e00-\u9fff]/.test(query);
  const runners = hasCjk
    ? [searchNominatim, searchPhoton]
    : [searchPhoton, searchNominatim];

  let lastError: unknown = null;
  for (const runner of runners) {
    if (signal?.aborted) {
      throw new DOMException('Geocoding aborted', 'AbortError');
    }
    try {
      const items = await runner(query, signal);
      if (items.length > 0) {
        writeCache(cacheKey, items);
        return items;
      }
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      lastError = err;
    }
  }

  if (lastError) {
    throw new Error('外部地理编码服务暂不可用，请直接在下方地图点选或手动输入 WGS-84 经纬度。');
  }
  return [];
}
