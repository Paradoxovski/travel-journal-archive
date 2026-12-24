import type { LocationMapCard } from '../../types/domain';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const MAX_MERCATOR_LAT = 85.05112878;

/** 低于该缩放级别时启用远景像素距离空间聚合，达到后自动展开为单地点挂卡 */
export const CLUSTER_EXPAND_ZOOM = 4.2;
/** 远景空间聚合默认屏幕像素半径（收紧至 56px，避免常规缩放把相隔千里的跨国地点过早合并） */
export const DEFAULT_CLUSTER_RADIUS_PX = 56;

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
  expandZoom: number;
}

export type MapMarkerRenderItem = SingleLocationMarkerItem | ClusterMarkerItem;

export interface ClusterEngineOptions {
  expandZoom?: number;
  radiusPx?: number;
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
  if (/^(?:中国[·・\s]*)?新疆(?:维吾尔自治区|自治区)?$/.test(country) || country === '中华人民共和国') {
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

/**
 * 通用数据驱动的远景地点空间聚合引擎
 * - 严格基于地点坐标与当前 zoom 计算像素距离聚类，不硬编码任何旅程或地点 ID
 * - 多地点聚落输出「N 处」，单地点保留「N 篇」与特殊记忆 ★ 标记
 */
export function computeMapMarkerItems(
  locations: readonly LocationMapCard[],
  zoom: number,
  options: ClusterEngineOptions = {}
): MapMarkerRenderItem[] {
  if (locations.length === 0) {
    return [];
  }

  const expandZoom = options.expandZoom ?? CLUSTER_EXPAND_ZOOM;
  const radiusPx = options.radiusPx ?? DEFAULT_CLUSTER_RADIUS_PX;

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

  if (zoom >= expandZoom) {
    return sortedLocations.map((location) => ({
      kind: 'location',
      id: location.id,
      lnglat: [location.lng, location.lat],
      location,
    }));
  }

  const worldSize = 256 * 2 ** zoom;
  const projected = sortedLocations.map((location) => ({
    location,
    pixel: lngLatToWorldPixel(location.lng, location.lat, zoom),
    countryKey: clusterCountry(location).toLowerCase(),
  }));

  // 以「当前像素半径内是否相连」的连通分量作为聚落（single-linkage）。
  // 旧实现按重要性顺序逐个取种子、再把半径内的后选地点吸进种子聚落：
  // 当京都—札幌已经聚成「日本」后，若缩小到成都—京都进入半径而成都—札幌仍在半径外，
  // 成都就会把京都单独夺走，留下「中国 · 日本」+ 孤立的札幌，且放大时无从还原。
  // 连通分量只依赖无向的像素距离，成员不会因优先级被拆散；
  // 因为像素距离随 zoom 单调缩放，放大后的聚落始终是此刻聚落的严格拆分（层级一致）。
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

  const items: MapMarkerRenderItem[] = [];
  for (const members of grouped.values()) {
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
      expandZoom: Math.max(expandZoom + 1.4, 5.6),
    });
  }

  return items;
}
