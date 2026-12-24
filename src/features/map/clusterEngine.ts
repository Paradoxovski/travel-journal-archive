import type { LocationMapCard } from '../../types/domain';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const MAX_MERCATOR_LAT = 85.05112878;

/** 保留导出以兼容既有引用；当前已统一为全缩放层级坐标聚合，不再在 4.2 强行拆散密集地点 */
export const CLUSTER_EXPAND_ZOOM = 4.2;
/** 桌面端默认空间聚合屏幕像素半径（保持单调一致，放大始终严格拆分聚合组） */
export const DEFAULT_CLUSTER_RADIUS_PX = 56;
/** 移动端窄屏紧凑聚合半径 */
export const COMPACT_CLUSTER_RADIUS_PX = 48;
/** 名额紧张时的局部聚合半径上限倍率（仅合并同国近邻，绝不强行合并相距遥远的地点） */
const DENSE_SECONDARY_RADIUS_MULTIPLIER = 1.45;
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
  /** 当前屏幕自适应照片卡名额；仅在超出名额时温和尝试局部二次聚合 */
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

/** 计算聚合组内成员在 zoom=0 基准下的最大两两世界像素距离 */
function computeMaxMemberSpreadAtZ0(members: readonly LocationMapCard[]): number {
  const z0Points = members.map((loc) => lngLatToWorldPixel(loc.lng, loc.lat, 0));
  let maxDist = 0;
  for (let i = 0; i < z0Points.length; i += 1) {
    for (let j = i + 1; j < z0Points.length; j += 1) {
      const dist = wrappedPixelDistance(z0Points[i], z0Points[j], 256);
      if (dist > maxDist) {
        maxDist = dist;
      }
    }
  }
  return maxDist;
}

/** 根据成员实际坐标分布计算点击聚合卡后的目标缩放级别与是否可继续缩放拆分 */
function computeClusterExpansion(
  members: readonly LocationMapCard[],
  currentZoom: number,
  baseRadiusPx: number,
  maxZoom: number
): { expandZoom: number; canExpandByZoom: boolean } {
  const maxSpreadZ0 = computeMaxMemberSpreadAtZ0(members);
  // 完全相同或几乎重合坐标：无法靠缩放拆开，直接走聚合地点列表
  if (maxSpreadZ0 <= 1e-6) {
    return { expandZoom: currentZoom, canExpandByZoom: false };
  }

  // 在最大缩放级别下最远两点依然落在聚合半径内：无法继续拆开
  const spreadAtMaxZoom = maxSpreadZ0 * 2 ** maxZoom;
  if (spreadAtMaxZoom <= baseRadiusPx * 1.05 || currentZoom >= maxZoom - 0.15) {
    return { expandZoom: maxZoom, canExpandByZoom: false };
  }

  // 让最远成员对拉开至聚合半径 1.35 倍以上，单次点击最多渐进推进 3.5 级避免过度跳变
  const splitZoom = Math.log2((baseRadiusPx * 1.35) / maxSpreadZ0);
  const desiredZoom = Math.max(currentZoom + 1.35, splitZoom + 0.35);
  const progressiveZoom = Math.min(desiredZoom, currentZoom + 3.5);
  const expandZoom = Number(
    Math.min(maxZoom, Math.max(currentZoom + 0.8, progressiveZoom)).toFixed(2)
  );
  return { expandZoom, canExpandByZoom: true };
}

/** 按同国连通分量执行单轮确定性像素距离聚合 */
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
      if (
        wrappedPixelDistance(projected[i].pixel, projected[j].pixel, worldSize) >
        radiusPx
      ) {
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
 * 统一多尺度数据驱动坐标聚合引擎
 * - 远景与近景采用同一套确定性同国连通分量算法（不再在 4.2 强行拆散重叠或同坐标地点）
 * - 缩放级别按 0.25 量化，防止微小缩放抖动导致聚合组 ID 与标题闪烁
 * - 名额紧张时允许在有限局部半径（<= 1.45x）内合并近邻，绝不强行合并遥远或跨国地点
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

  let groups = clusterProjectedLocations(projected, worldSize, baseRadiusPx);

  // 若屏幕自适应名额紧张且结果数仍超过名额，仅在有限局部半径内做一次温和近邻合并
  // 遥远地点与不同国家地点保持独立可见，绝不强行合并或降级为消失
  if (
    typeof options.adaptiveQuota === 'number' &&
    options.adaptiveQuota > 0 &&
    groups.length > options.adaptiveQuota &&
    quantizedZoom < maxZoom - 0.15
  ) {
    const secondaryRadiusPx = Math.round(
      baseRadiusPx * DENSE_SECONDARY_RADIUS_MULTIPLIER
    );
    const tightenedGroups = clusterProjectedLocations(
      projected,
      worldSize,
      secondaryRadiusPx
    );
    if (tightenedGroups.length < groups.length) {
      groups = tightenedGroups;
    }
  }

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
