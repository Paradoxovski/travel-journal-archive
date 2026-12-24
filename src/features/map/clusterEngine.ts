import type { LocationMapCard } from '../../types/domain';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const MAX_MERCATOR_LAT = 85.05112878;

/** 保留导出以兼容既有引用 */
export const CLUSTER_EXPAND_ZOOM = 4.2;
/** 桌面端重合像素聚合半径（方案 B：仅物理上几乎重合、无法在当前缩放区分的地点才聚合） */
export const DEFAULT_CLUSTER_RADIUS_PX = 2.5;
/** 移动端窄屏重合像素聚合半径 */
export const COMPACT_CLUSTER_RADIUS_PX = 2.5;
/** 地理坐标近似重合阈值（约 450 米；跨缩放始终保持聚合入口，点击打开地点列表） */
export const COINCIDENT_GEO_THRESHOLD_DEG = 0.004;
/** 默认最大地图缩放级别（与 styleConfig.ts MAP_ZOOM_LIMITS.maxZoom 对齐） */
const DEFAULT_MAX_ZOOM = 12.5;
/** 聚合缩放量化步长（0.25 级），防止微小缩放抖动导致聚落 ID / 标题反复变化 */
const ZOOM_QUANTIZE_STEP = 4;

export interface SingleLocationMarkerItem {
  kind: 'location';
  id: string;
  lnglat: [number, number];
  location: LocationMapCard;
}

export interface ClusterMarkerItem {
  kind: 'cluster';
  id: string;
  lnglat: [number, number];
  label: string;
  locationCount: number;
  totalJournalCount: number;
  hasSpecial: boolean;
  coverThumbUrl: string;
  memberLocationIds: string[];
  /** 点击聚合卡建议飞往的目标缩放级别 */
  expandZoom: number;
  /** 在合理最大缩放级别内是否还能通过继续放大拆分成员；false 表示同坐标或已不可分，应直接弹出地点列表 */
  canExpandByZoom: boolean;
}

export type MapMarkerRenderItem = SingleLocationMarkerItem | ClusterMarkerItem;

export interface ClusterEngineOptions {
  expandZoom?: number;
  radiusPx?: number;
  /** 手机窄屏使用紧凑半径 */
  compact?: boolean;
  /** 地图最大缩放级别，用于判断聚合组是否还能通过放大拆开 */
  maxZoom?: number;
  /** 保留可选字段以兼容既有调用签名；方案 B 不再因名额紧张扩大聚合半径 */
  adaptiveQuota?: number;
}

/** 将 WGS-84 经纬度投影到指定缩放级别下的 Web Mercator 世界像素坐标（256px 瓦片基准） */
function lngLatToWorldPixel(
  lng: number,
  lat: number,
  zoom: number
): { x: number; y: number } {
  const worldSize = 256 * 2 ** zoom;
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const latRad = clampedLat * DEG2RAD;
  const x = ((wrappedLng + 180) / 360) * worldSize;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
    worldSize;
  return { x, y };
}

/** 计算考虑日期变更线环绕后的最短水平像素距离 */
function wrappedPixelDistance(
  a: { x: number; y: number },
  b: { x: number; y: number },
  worldSize: number
): number {
  let dx = Math.abs(a.x - b.x);
  if (dx > worldSize / 2) {
    dx = worldSize - dx;
  }
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/** 计算两点经纬度的近似球面角距离（度，考虑 ±180° 环绕与高纬度余弦收缩） */
function approxGeoDistanceDeg(
  a: { lng: number; lat: number },
  b: { lng: number; lat: number }
): number {
  let dLng = Math.abs(a.lng - b.lng);
  if (dLng > 180) {
    dLng = 360 - dLng;
  }
  const avgLatRad = ((a.lat + b.lat) / 2) * DEG2RAD;
  const scaledDLng = dLng * Math.cos(avgLatRad);
  const dLat = a.lat - b.lat;
  return Math.hypot(scaledDLng, dLat);
}

/** 计算一组地点的经度环绕安全球面/圆均值质心，避免跨越 ±180° 时落到地球另一侧 */
function computeCentroidLngLat(
  locations: readonly LocationMapCard[]
): [number, number] {
  let sumSinLng = 0;
  let sumCosLng = 0;
  let sumLat = 0;

  for (const loc of locations) {
    const lngRad = loc.lng * DEG2RAD;
    sumSinLng += Math.sin(lngRad);
    sumCosLng += Math.cos(lngRad);
    sumLat += loc.lat;
  }

  const avgLng = Math.atan2(sumSinLng, sumCosLng) * RAD2DEG;
  const avgLat = sumLat / locations.length;
  return [avgLng, avgLat];
}

/** 聚合使用国家名称，兼容将新疆名称填在国家字段中的已有地点。 */
function clusterCountry(location: LocationMapCard): string {
  const country = location.country.trim();
  if (
    /^(?:中国[·・\s]*)?新疆(?:维吾尔自治区|自治区)?$/.test(country) ||
    country === '中华人民共和国'
  ) {
    return '中国';
  }
  return country;
}

/**
 * 根据成员地点严格推导聚落标题（严禁硬编码或用单个子区域错误概括跨国集合）
 * - 同国聚合使用国家名，地区保留在地点档案中
 * - 两国聚合：返回「国家A · 国家B」（如中国 · 日本）
 * - 三国及以上聚合：返回「国家A · 国家B 等N国」
 */
function buildClusterLabel(members: readonly LocationMapCard[]): string {
  const countries = Array.from(
    new Set(members.map(clusterCountry).filter(Boolean))
  );

  if (countries.length === 1) {
    return countries[0];
  }

  if (countries.length === 2) {
    return `${countries[0]} · ${countries[1]}`;
  }

  if (countries.length >= 3) {
    return `${countries[0]} · ${countries[1]} 等${countries.length}国`;
  }

  // 若全部成员均无国家字段，则退化为精确地名组合
  const names = Array.from(
    new Set(members.map((loc) => loc.name.trim()).filter(Boolean))
  );
  if (names.length === 1) {
    return names[0];
  }
  if (names.length === 2) {
    return `${names[0]} · ${names[1]}`;
  }
  if (names.length >= 3) {
    return `${names[0]} 等${members.length}处`;
  }
  return `${members.length} 处地点`;
}

/** 选择聚落代表封面（优先特殊记忆且手记数更多的地点） */
function pickClusterCover(members: readonly LocationMapCard[]): string {
  const sorted = members.slice().sort((a, b) => {
    if (a.hasSpecialJournal !== b.hasSpecialJournal) {
      return a.hasSpecialJournal ? -1 : 1;
    }
    if (a.publishedJournalCount !== b.publishedJournalCount) {
      return b.publishedJournalCount - a.publishedJournalCount;
    }
    return a.id.localeCompare(b.id);
  });
  return sorted[0].resolvedThumbUrl;
}

/** 计算聚合组内成员在 zoom=0 基准下的最大两两世界像素距离与最大地理角距离 */
function computeMaxMemberSpread(members: readonly LocationMapCard[]): {
  maxSpreadZ0: number;
  maxGeoDeg: number;
} {
  const z0Points = members.map((loc) => lngLatToWorldPixel(loc.lng, loc.lat, 0));
  let maxSpreadZ0 = 0;
  let maxGeoDeg = 0;
  for (let i = 0; i < z0Points.length; i += 1) {
    for (let j = i + 1; j < z0Points.length; j += 1) {
      const dist = wrappedPixelDistance(z0Points[i], z0Points[j], 256);
      if (dist > maxSpreadZ0) {
        maxSpreadZ0 = dist;
      }
      const geoDist = approxGeoDistanceDeg(members[i], members[j]);
      if (geoDist > maxGeoDeg) {
        maxGeoDeg = geoDist;
      }
    }
  }
  return { maxSpreadZ0, maxGeoDeg };
}

/** 根据成员实际坐标分布计算点击聚合卡后的目标缩放级别与是否可继续缩放拆分 */
function computeClusterExpansion(
  members: readonly LocationMapCard[],
  currentZoom: number,
  baseRadiusPx: number,
  maxZoom: number
): { expandZoom: number; canExpandByZoom: boolean } {
  const { maxSpreadZ0, maxGeoDeg } = computeMaxMemberSpread(members);
  // 地理坐标完全相同或处于重合阈值内：任何缩放级别均不可拆开，直接走聚合地点列表
  if (maxSpreadZ0 <= 1e-6 || maxGeoDeg <= COINCIDENT_GEO_THRESHOLD_DEG) {
    return { expandZoom: currentZoom, canExpandByZoom: false };
  }

  // 在最大缩放级别下最远两点依然落在像素聚合半径内：无法继续拆开
  const spreadAtMaxZoom = maxSpreadZ0 * 2 ** maxZoom;
  if (spreadAtMaxZoom <= baseRadiusPx * 1.05 || currentZoom >= maxZoom - 0.15) {
    return { expandZoom: maxZoom, canExpandByZoom: false };
  }

  // 让最远成员对拉开至明显分离的距离，单次点击最多渐进推进 3.5 级避免过度跳变
  const splitZoom = Math.log2((Math.max(baseRadiusPx, 12) * 1.6) / maxSpreadZ0);
  const desiredZoom = Math.max(currentZoom + 1.5, splitZoom + 0.35);
  const progressiveZoom = Math.min(desiredZoom, currentZoom + 3.5);
  const expandZoom = Number(
    Math.min(maxZoom, Math.max(currentZoom + 0.8, progressiveZoom)).toFixed(2)
  );
  return { expandZoom, canExpandByZoom: true };
}

/** 按同国连通分量执行确定性重合聚合（仅合并地理近重合或当前缩放像素近重合地点） */
function clusterProjectedLocations(
  projected: ReadonlyArray<{
    location: LocationMapCard;
    pixel: { x: number; y: number };
    countryKey: string;
  }>,
  worldSize: number,
  radiusPx: number
): LocationMapCard[][] {
  const parent = projected.map((_, index) => index);
  const findRoot = (index: number): number => {
    let root = index;
    while (parent[root] !== root) {
      root = parent[root];
    }
    let cursor = index;
    while (parent[cursor] !== cursor) {
      const next = parent[cursor];
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };

  for (let i = 0; i < projected.length; i += 1) {
    for (let j = i + 1; j < projected.length; j += 1) {
      // 严禁跨国合并：不同国家永不合成同一个聚合组
      if (projected[i].countryKey !== projected[j].countryKey) {
        continue;
      }
      const isGeoCoincident =
        approxGeoDistanceDeg(projected[i].location, projected[j].location) <=
        COINCIDENT_GEO_THRESHOLD_DEG;
      const isPixelCoincident =
        wrappedPixelDistance(projected[i].pixel, projected[j].pixel, worldSize) <=
        radiusPx;
      if (!isGeoCoincident && !isPixelCoincident) {
        continue;
      }
      const rootI = findRoot(i);
      const rootJ = findRoot(j);
      if (rootI === rootJ) {
        continue;
      }
      // 始终让较靠前（更重要）的根作为聚落根，保证分组与成员顺序稳定、可复现。
      if (rootI < rootJ) {
        parent[rootJ] = rootI;
      } else {
        parent[rootI] = rootJ;
      }
    }
  }

  const grouped = new Map<number, LocationMapCard[]>();
  for (let i = 0; i < projected.length; i += 1) {
    const root = findRoot(i);
    const bucket = grouped.get(root);
    if (bucket) {
      bucket.push(projected[i].location);
    } else {
      grouped.set(root, [projected[i].location]);
    }
  }

  return Array.from(grouped.values());
}

/**
 * 方案 B：严格同坐标/近重合坐标聚合引擎
 * - 仅当同国家多个地点的地理坐标近似重合（<= 0.004°，约 450m）或在当前缩放下屏幕像素距离 <= 2.5px
 *   确实无法区分时才聚合；其余独立地点在远/中/近景均保持独立照片挂卡
 * - 彻底移除基于 adaptiveQuota 的二次扩大半径逻辑，绝不因屏幕空间或缩放拉远吞并独立地点
 * - 缩放级别按 0.25 量化，防止微小缩放抖动导致聚合组 ID 与标题闪烁
 */
export function computeMapMarkerItems(
  locations: readonly LocationMapCard[],
  zoom: number,
  options: ClusterEngineOptions = {}
): MapMarkerRenderItem[] {
  if (locations.length === 0) {
    return [];
  }

  const maxZoom = options.maxZoom ?? DEFAULT_MAX_ZOOM;
  const baseRadiusPx =
    options.radiusPx ??
    (options.compact ? COMPACT_CLUSTER_RADIUS_PX : DEFAULT_CLUSTER_RADIUS_PX);
  const quantizedZoom = Math.round(zoom * ZOOM_QUANTIZE_STEP) / ZOOM_QUANTIZE_STEP;

  // 稳定排序（特殊记忆优先 → 手记数降序 → UUID 升序），保证聚合结果确定性
  const sortedLocations = locations.slice().sort((a, b) => {
    if (a.hasSpecialJournal !== b.hasSpecialJournal) {
      return a.hasSpecialJournal ? -1 : 1;
    }
    if (a.publishedJournalCount !== b.publishedJournalCount) {
      return b.publishedJournalCount - a.publishedJournalCount;
    }
    return a.id.localeCompare(b.id);
  });

  const worldSize = 256 * 2 ** quantizedZoom;
  const projected = sortedLocations.map((location) => ({
    location,
    pixel: lngLatToWorldPixel(location.lng, location.lat, quantizedZoom),
    countryKey: clusterCountry(location).toLowerCase(),
  }));

  const groups = clusterProjectedLocations(projected, worldSize, baseRadiusPx);

  const items: MapMarkerRenderItem[] = [];
  for (const members of groups) {
    if (members.length === 1) {
      const loc = members[0];
      items.push({
        kind: 'location',
        id: loc.id,
        lnglat: [loc.lng, loc.lat],
        location: loc,
      });
      continue;
    }

    const memberIds = members.map((loc) => loc.id).sort();
    const { expandZoom, canExpandByZoom } = computeClusterExpansion(
      members,
      zoom,
      baseRadiusPx,
      maxZoom
    );
    items.push({
      kind: 'cluster',
      id: `cluster:${memberIds.join('|')}`,
      lnglat: computeCentroidLngLat(members),
      label: buildClusterLabel(members),
      locationCount: members.length,
      totalJournalCount: members.reduce(
        (sum, loc) => sum + loc.publishedJournalCount,
        0
      ),
      hasSpecial: members.some((loc) => loc.hasSpecialJournal),
      coverThumbUrl: pickClusterCover(members),
      memberLocationIds: memberIds,
      expandZoom,
      canExpandByZoom,
    });
  }

  return items;
}
