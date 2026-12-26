/**
 * 国内网络可直连的公开地理编码检索服务（标准 WGS-84 坐标，零火星坐标偏移）
 * - 主源：ArcGIS World Geocoding Service（geocode.arcgis.com，实测国内直连快且免密钥、返回 wkid 4326）
 * - 备源：Photon (photon.komoot.io) 与 Nominatim (nominatim.openstreetmap.org) 自动降级兜底
 * - 内置内存缓存、AbortSignal 取消、8 秒超时与清晰错误提示
 */

export interface GeocodingCandidate {
  id: string;
  name: string;
  displayLabel: string;
  country: string;
  /** 兼容保留字段：既有大区/地区展示文本 */
  region: string | null;
  /** 一级行政区（省 / 自治区 / 直辖市 / 特别行政区 / 州 / 府 / 道等，仅来自结构化返回） */
  province: string | null;
  /** 二级行政区 / 城市（地级市 / 自治州 / 地区 / 城市，仅来自结构化返回） */
  city: string | null;
  lng: number;
  lat: number;
  provider: 'arcgis' | 'photon' | 'nominatim';
}

interface ArcGisCandidate {
  address?: string;
  location?: { x?: number; y?: number };
  score?: number;
  attributes?: {
    Match_addr?: string;
    ShortLabel?: string;
    City?: string;
    Subregion?: string;
    Region?: string;
    Country?: string;
    CntryName?: string;
  };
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
    town?: string;
    municipality?: string;
    county?: string;
    province?: string;
    region?: string;
  };
}

const ISO3_TO_ZH_COUNTRY: Record<string, string> = {
  CHN: '中国',
  JPN: '日本',
  KOR: '韩国',
  TWN: '中国台湾',
  HKG: '中国香港',
  MAC: '中国澳门',
  THA: '泰国',
  VNM: '越南',
  SGP: '新加坡',
  MYS: '马来西亚',
  IDN: '印度尼西亚',
  PHL: '菲律宾',
  ISL: '冰岛',
  ESP: '西班牙',
  FRA: '法国',
  ITA: '意大利',
  DEU: '德国',
  GBR: '英国',
  CHE: '瑞士',
  AUT: '奥地利',
  NLD: '荷兰',
  NOR: '挪威',
  SWE: '瑞典',
  FIN: '芬兰',
  DNK: '丹麦',
  GRC: '希腊',
  PRT: '葡萄牙',
  USA: '美国',
  CAN: '加拿大',
  AUS: '澳大利亚',
  NZL: '新西兰',
};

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

/** 检测字符串是否主要为假名（如 きょうと），优先选取汉字区划名 */
function isMostlyKana(text: string): boolean {
  return /^[\u3040-\u30ff\s]+$/.test(text.trim());
}

function normalizeArcGisCountry(countryCode?: string, cntryName?: string): string {
  const code = countryCode?.trim().toUpperCase();
  if (code && ISO3_TO_ZH_COUNTRY[code]) {
    return ISO3_TO_ZH_COUNTRY[code];
  }
  const raw = cntryName?.trim() ?? '';
  if (!raw || raw.toLowerCase() === 'china') return code === 'CHN' ? '中国' : raw;
  return raw;
}

/** 解析 ArcGIS 返回结果（导出便于单元测试） */
export function parseArcGisCandidates(
  rawCandidates: readonly ArcGisCandidate[],
  fallbackQuery: string
): GeocodingCandidate[] {
  const results: GeocodingCandidate[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < rawCandidates.length; i += 1) {
    const item = rawCandidates[i];
    const x = item.location?.x;
    const y = item.location?.y;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      continue;
    }
    const attr = item.attributes;
    const name = attr?.ShortLabel?.trim() || item.address?.trim() || fallbackQuery;
    const country = normalizeArcGisCountry(attr?.Country, attr?.CntryName);

    // 分别保留一级行政区（Region）与二级行政区/城市（Subregion / City），不再压扁为单一字段
    const cleanField = (val?: string): string | null => {
      const trimmed = val?.trim() ?? '';
      if (!trimmed || isMostlyKana(trimmed)) return null;
      return trimmed;
    };
    const province = cleanField(attr?.Region);
    const rawSubregion = cleanField(attr?.Subregion);
    const rawCity = cleanField(attr?.City);
    const city =
      (rawCity && rawCity !== province ? rawCity : null) ??
      (rawSubregion && rawSubregion !== province ? rawSubregion : null);

    // 兼容既有 region 展示字段
    const region =
      (province && province !== name ? province : null) ??
      (city && city !== name ? city : null);

    const lng = Number(x.toFixed(5));
    const lat = Number(y.toFixed(5));
    const dedupKey = `${name}|${lng.toFixed(3)}|${lat.toFixed(3)}`;
    if (seen.has(dedupKey)) {
      continue;
    }
    seen.add(dedupKey);

    const displayLabel = [
      attr?.Match_addr?.trim() || name,
      city && !(attr?.Match_addr ?? '').includes(city) ? city : null,
      province && !(attr?.Match_addr ?? '').includes(province) ? province : null,
      country && !(attr?.Match_addr ?? '').includes(country) ? country : null,
    ]
      .filter(Boolean)
      .join(' · ');

    results.push({
      id: `arcgis-${i}-${lng.toFixed(4)}-${lat.toFixed(4)}`,
      name,
      displayLabel: displayLabel || name,
      country,
      region,
      province,
      city,
      lng,
      lat,
      provider: 'arcgis',
    });
  }

  return results;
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

async function searchArcGis(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingCandidate[]> {
  const url =
    'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates' +
    `?SingleLine=${encodeURIComponent(query)}` +
    '&f=json&maxLocations=6&langCode=zh-CN' +
    '&outFields=Match_addr,ShortLabel,City,Region,Subregion,Country,CntryName';

  const data = await fetchJsonWithTimeout<{ candidates?: ArcGisCandidate[] }>(
    url,
    signal
  );
  const raw = Array.isArray(data.candidates) ? data.candidates : [];
  return parseArcGisCandidates(raw, query);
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
    const province = props?.state?.trim() || null;
    const rawCity = props?.city?.trim() || props?.county?.trim() || null;
    const city = rawCity && rawCity !== province ? rawCity : null;
    const region = (province && province !== name ? province : null) ?? (city && city !== name ? city : null);
    const displayLabel = [
      name,
      city && city !== name ? city : null,
      province && province !== name ? province : null,
      country,
    ]
      .filter(Boolean)
      .join(' · ');

    results.push({
      id: `photon-${props?.osm_id ?? i}-${coords[0].toFixed(4)}`,
      name,
      displayLabel: displayLabel || name,
      country,
      region,
      province,
      city,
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
    const province =
      row.address?.state?.trim() ||
      row.address?.province?.trim() ||
      row.address?.region?.trim() ||
      null;
    const rawCity =
      row.address?.city?.trim() ||
      row.address?.town?.trim() ||
      row.address?.municipality?.trim() ||
      row.address?.county?.trim() ||
      null;
    const city = rawCity && rawCity !== province ? rawCity : null;
    const region = (province && province !== name ? province : null) ?? (city && city !== name ? city : null);

    results.push({
      id: `nom-${row.place_id ?? i}`,
      name,
      displayLabel:
        row.display_name?.trim() ||
        [name, city, province, country].filter(Boolean).join(' · '),
      country,
      region,
      province,
      city,
      lng: Number(lng.toFixed(5)),
      lat: Number(lat.toFixed(5)),
      provider: 'nominatim',
    });
  }
  return results;
}

/**
 * 搜索地名候选：国内直连 ArcGIS World Geocoding Service 优先（WGS-84 零偏移），
 * 若无结果或网络超时则自动依次回退 Photon / Nominatim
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

  const runners = [searchArcGis, searchPhoton, searchNominatim];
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
    throw new Error('地名检索服务暂时繁忙，请直接在下方地图点选或手动输入 WGS-84 经纬度。');
  }
  return [];
}
