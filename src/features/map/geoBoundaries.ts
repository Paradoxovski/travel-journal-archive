import { normalizeCountry } from './regionNormalization';

export interface CompactBoundaryPolygon {
  /** [minLng, minLat, maxLng, maxLat] */
  bbox: [number, number, number, number];
  /** rings[0] 为外环，rings[1..] 为内孔洞 */
  rings: Array<Array<[number, number]>>;
}

export interface CompactBoundaryItem {
  /** 国家为 ISO 3166-1 alpha-2（台湾/港澳统一归属 CN），中国省份为 34 省标准全称 */
  key: string;
  bbox: [number, number, number, number];
  polygons: CompactBoundaryPolygon[];
}

export interface CompactBoundaryDataset {
  version: string;
  license: string;
  crs: string;
  items: CompactBoundaryItem[];
}

export interface BoundaryMatchResult {
  key: string;
  exact: boolean;
  distDeg?: number;
}

const DEFAULT_COASTAL_TOLERANCE_DEG = 0.16;

let worldPromise: Promise<CompactBoundaryDataset | null> | null = null;
let worldCache: CompactBoundaryDataset | null = null;
let chinaPromise: Promise<CompactBoundaryDataset | null> | null = null;
let chinaCache: CompactBoundaryDataset | null = null;

function sqSegDist(
  px: number,
  py: number,
  p1: [number, number],
  p2: [number, number]
): number {
  let x = p1[0];
  let y = p1[1];
  let dx = p2[0] - x;
  let dy = p2[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = p2[0];
      y = p2[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = px - x;
  dy = py - y;
  return dx * dx + dy * dy;
}

function pointInRing(
  lng: number,
  lat: number,
  ring: readonly [number, number][]
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

function pointOnRingBoundary(
  lng: number,
  lat: number,
  ring: readonly [number, number][],
  epsSq = 1e-16
): boolean {
  for (let i = 0; i < ring.length - 1; i += 1) {
    if (sqSegDist(lng, lat, ring[i], ring[i + 1]) <= epsSq) {
      return true;
    }
  }
  return false;
}

function pointInPolygon(
  lng: number,
  lat: number,
  poly: CompactBoundaryPolygon
): boolean {
  const [minX, minY, maxX, maxY] = poly.bbox;
  if (lng < minX || lng > maxX || lat < minY || lat > maxY) {
    return false;
  }
  if (pointOnRingBoundary(lng, lat, poly.rings[0])) {
    return true;
  }
  if (!pointInRing(lng, lat, poly.rings[0])) {
    return false;
  }
  for (let i = 1; i < poly.rings.length; i += 1) {
    if (
      !pointOnRingBoundary(lng, lat, poly.rings[i]) &&
      pointInRing(lng, lat, poly.rings[i])
    ) {
      return false;
    }
  }
  return true;
}

function minDistToRingDeg(
  lng: number,
  lat: number,
  ring: readonly [number, number][]
): number {
  let minSq = Infinity;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const sq = sqSegDist(lng, lat, ring[i], ring[i + 1]);
    if (sq < minSq) {
      minSq = sq;
    }
  }
  return Math.sqrt(minSq);
}

/** 归一化经度至 [-180, 180] 防止跨日界线投影偏移 */
function normalizeLng(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lng > 0 ? 180 : wrapped;
}

/**
 * 精确 AABB 预筛 + 含孔洞射线法点包含匹配（支持沿海小容差回退）
 */
export function matchBoundaryDataset(
  dataset: CompactBoundaryDataset | null,
  rawLng: number,
  rawLat: number,
  coastalToleranceDeg = DEFAULT_COASTAL_TOLERANCE_DEG
): BoundaryMatchResult | null {
  if (!dataset || !Number.isFinite(rawLng) || !Number.isFinite(rawLat)) {
    return null;
  }
  const lng = normalizeLng(rawLng);
  const lat = Math.max(-90, Math.min(90, rawLat));

  // 1. 优先精确命中多边形内部（支持小国优先：面积更小者放在高命中精度）
  const exactHits: Array<{ key: string; area: number }> = [];
  for (const item of dataset.items) {
    const [minX, minY, maxX, maxY] = item.bbox;
    if (lng < minX || lng > maxX || lat < minY || lat > maxY) {
      continue;
    }
    for (const poly of item.polygons) {
      if (pointInPolygon(lng, lat, poly)) {
        const area =
          Math.max(1e-8, poly.bbox[2] - poly.bbox[0]) *
          Math.max(1e-8, poly.bbox[3] - poly.bbox[1]);
        exactHits.push({ key: item.key, area });
        break;
      }
    }
  }
  if (exactHits.length > 0) {
    // 若存在嵌套飞地（如梵蒂冈/圣马力诺嵌套在意大利内、摩纳哥紧贴法国），优先面积更小的精确实体
    exactHits.sort((a, b) => a.area - b.area);
    return { key: exactHits[0].key, exact: true };
  }

  if (coastalToleranceDeg <= 0) {
    return null;
  }

  // 2. 沿海缓冲回退（避免港口/岛礁因矢量简化误差几百米落海；同时兼容 ±180° 跨日界线邻近匹配）
  const probeLngs: number[] = [lng];
  if (lng > 180 - coastalToleranceDeg) {
    probeLngs.push(lng - 360);
  } else if (lng < -180 + coastalToleranceDeg) {
    probeLngs.push(lng + 360);
  }

  const nearHits: Array<{ key: string; dist: number; area: number }> = [];
  for (const item of dataset.items) {
    const [minX, minY, maxX, maxY] = item.bbox;
    if (
      lat < minY - coastalToleranceDeg ||
      lat > maxY + coastalToleranceDeg
    ) {
      continue;
    }
    const matchingLngs = probeLngs.filter(
      (pLng) =>
        pLng >= minX - coastalToleranceDeg && pLng <= maxX + coastalToleranceDeg
    );
    if (matchingLngs.length === 0) {
      continue;
    }
    let itemMinDist = coastalToleranceDeg;
    let itemArea = Infinity;
    for (const poly of item.polygons) {
      const [pMinX, pMinY, pMaxX, pMaxY] = poly.bbox;
      if (
        lat < pMinY - coastalToleranceDeg ||
        lat > pMaxY + coastalToleranceDeg
      ) {
        continue;
      }
      for (const pLng of matchingLngs) {
        if (
          pLng < pMinX - coastalToleranceDeg ||
          pLng > pMaxX + coastalToleranceDeg
        ) {
          continue;
        }
        const dist = minDistToRingDeg(pLng, lat, poly.rings[0]);
        if (dist < itemMinDist) {
          itemMinDist = dist;
          itemArea =
            Math.max(1e-9, pMaxX - pMinX) * Math.max(1e-9, pMaxY - pMinY);
        }
      }
    }
    if (itemMinDist < coastalToleranceDeg) {
      nearHits.push({ key: item.key, dist: itemMinDist, area: itemArea });
    }
  }

  if (nearHits.length === 0) {
    return null;
  }

  // 若存在紧贴海岸线（<= 0.025° ≈ 2.8km）的微型独立实体，优先返回该微国避免被邻近大国 50m 海岸线吞并
  const microCoastalHit = nearHits
    .filter((h) => h.area < 0.02 && h.dist <= 0.025)
    .sort((a, b) => a.dist - b.dist || a.area - b.area)[0];
  if (microCoastalHit) {
    return {
      key: microCoastalHit.key,
      exact: false,
      distDeg: Number(microCoastalHit.dist.toFixed(4)),
    };
  }

  nearHits.sort((a, b) => a.dist - b.dist || a.area - b.area);
  return {
    key: nearHits[0].key,
    exact: false,
    distDeg: Number(nearHits[0].dist.toFixed(4)),
  };
}

/** 异步懒加载全球国家离线边界（单次请求、内存缓存，零阻塞首屏） */
export async function loadWorldCountryBoundaries(): Promise<CompactBoundaryDataset | null> {
  if (worldCache) return worldCache;
  if (typeof fetch === 'undefined') return null;
  if (!worldPromise) {
    worldPromise = fetch('/geo/world-countries.json')
      .then((res) => (res.ok ? (res.json() as Promise<CompactBoundaryDataset>) : null))
      .then((data) => {
        if (data && Array.isArray(data.items)) {
          worldCache = data;
          return data;
        }
        return null;
      })
      .catch(() => null);
  }
  return worldPromise;
}

/** 异步懒加载中国 34 省级行政区离线边界（含台湾省与新疆维吾尔自治区，单次请求、内存缓存） */
export async function loadChinaProvinceBoundaries(): Promise<CompactBoundaryDataset | null> {
  if (chinaCache) return chinaCache;
  if (typeof fetch === 'undefined') return null;
  if (!chinaPromise) {
    chinaPromise = fetch('/geo/china-provinces.json')
      .then((res) => (res.ok ? (res.json() as Promise<CompactBoundaryDataset>) : null))
      .then((data) => {
        if (data && Array.isArray(data.items)) {
          chinaCache = data;
          return data;
        }
        return null;
      })
      .catch(() => null);
  }
  return chinaPromise;
}

/** 测试辅助：允许纯函数单元测试直接注入内存边界数据而不依赖浏览器 fetch */
export function setCachedBoundariesForTest(
  world: CompactBoundaryDataset | null,
  china: CompactBoundaryDataset | null
): void {
  worldCache = world;
  chinaCache = china;
  worldPromise = world ? Promise.resolve(world) : null;
  chinaPromise = china ? Promise.resolve(china) : null;
}

export function getCachedWorldBoundaries(): CompactBoundaryDataset | null {
  return worldCache;
}

export function getCachedChinaBoundaries(): CompactBoundaryDataset | null {
  return chinaCache;
}

/** 同步点包含：查询给定 WGS-84 坐标所属规范 ISO 国家代码（台湾/港澳统一归属 CN；公海返回 null） */
export function matchCountryIsoAtCoordinate(
  lng: number,
  lat: number,
  worldDataset: CompactBoundaryDataset | null = worldCache,
  coastalToleranceDeg = DEFAULT_COASTAL_TOLERANCE_DEG
): string | null {
  const hit = matchBoundaryDataset(worldDataset, lng, lat, coastalToleranceDeg);
  if (!hit) return null;
  // 双保险：确保无论数据层如何标记，台湾/新疆/港澳永不独立于 CN
  const norm = normalizeCountry(hit.key);
  return norm.countryIso ?? hit.key.toUpperCase();
}

/** 同步点包含：查询中国境内给定 WGS-84 坐标所属规范 34 省级全称（含台湾省与新疆维吾尔自治区） */
export function matchChinaProvinceAtCoordinate(
  lng: number,
  lat: number,
  chinaDataset: CompactBoundaryDataset | null = chinaCache,
  coastalToleranceDeg = DEFAULT_COASTAL_TOLERANCE_DEG
): string | null {
  const hit = matchBoundaryDataset(chinaDataset, lng, lat, coastalToleranceDeg);
  return hit ? hit.key : null;
}
