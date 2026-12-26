import type { LocationMapCard } from '../../types/domain';
import {
  matchBoundaryDataset,
  matchCountryIsoAtCoordinate,
  type CompactBoundaryDataset,
} from './geoBoundaries';
import {
  isEuropeCountryIso,
  ISO_TO_CHINESE_COUNTRY,
  normalizeCountry,
  normalizeProvince,
} from './regionNormalization';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const FALLBACK_COVER_URL = '/fallback-cover.svg';

export const CHINA_GROUP_ID = 'region:country:CN';
export const EUROPE_GROUP_ID = 'region:world:EUROPE';

export type AdminGroupLevel = 'world' | 'country' | 'province';
export type AdminViewLevel = AdminGroupLevel | 'location';

export interface RegionGeoBounds {
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
  lngSpan: number;
  latSpan: number;
  crossesAntimeridian: boolean;
}

export interface GeoAttributionConflict {
  locationId: string;
  locationName: string;
  databaseCountryIso: string;
  coordinateCountryIso: string;
  lng: number;
  lat: number;
}

export type ChinaProvinceSource = 'database' | 'boundary' | 'direct';
export type ChinaProvinceConfidence = 'high' | 'medium' | 'none';

export interface ChinaProvinceResolution {
  provinceKey: string | null;
  provinceName: string | null;
  source: ChinaProvinceSource;
  confidence: ChinaProvinceConfidence;
  reason: string;
}

/**
 * 确定性中国省级归属解析器（纯函数，绝不修改数据库与原始坐标）：
 * - 第一优先级：数据库有效 province 字段（规范化为 34 省级标准全称，不被坐标覆盖）
 * - 第二优先级：离线省级边界 WGS-84 点包含匹配（仅在数据库 province 缺失或无效时启用）
 * - 第三优先级：direct（经纬度无效、边界数据缺失或无法可靠唯一命中时执行）
 */
export function resolveChinaProvince(
  location: Pick<LocationMapCard, 'province' | 'lng' | 'lat'>,
  provinceBoundaries: CompactBoundaryDataset | null = null
): ChinaProvinceResolution {
  // 1. 数据库有效 province 最高优先
  const dbProvince = normalizeProvince('CN', location.province);
  if (dbProvince) {
    return {
      provinceKey: dbProvince,
      provinceName: dbProvince,
      source: 'database',
      confidence: 'high',
      reason: 'matched-database-province',
    };
  }

  // 2. 校验原始 WGS-84 经纬度有效性
  if (
    !Number.isFinite(location.lng) ||
    !Number.isFinite(location.lat) ||
    location.lng < -180 ||
    location.lng > 180 ||
    location.lat < -90 ||
    location.lat > 90
  ) {
    return {
      provinceKey: null,
      provinceName: null,
      source: 'direct',
      confidence: 'none',
      reason: 'invalid-coordinate',
    };
  }

  // 3. 边界数据不可用时保持 direct
  if (!provinceBoundaries || provinceBoundaries.items.length === 0) {
    return {
      provinceKey: null,
      provinceName: null,
      source: 'direct',
      confidence: 'none',
      reason: 'boundary-dataset-missing',
    };
  }

  // 4. 先执行零容差精确点包含匹配（支持 MultiPolygon 与内孔洞）
  const exactHit = matchBoundaryDataset(
    provinceBoundaries,
    location.lng,
    location.lat,
    0
  );
  if (exactHit && exactHit.exact) {
    const canonical = normalizeProvince('CN', exactHit.key) ?? exactHit.key;
    return {
      provinceKey: canonical,
      provinceName: canonical,
      source: 'boundary',
      confidence: 'high',
      reason: 'exact-polygon-match',
    };
  }

  // 5. 沿海/简化矢量微容差回退（0.08° ≈ 8.8km，仅补足 10m 简化海岸线/港口误差）
  const tolHit = matchBoundaryDataset(
    provinceBoundaries,
    location.lng,
    location.lat,
    0.08
  );
  if (tolHit) {
    const canonical = normalizeProvince('CN', tolHit.key) ?? tolHit.key;
    return {
      provinceKey: canonical,
      provinceName: canonical,
      source: 'boundary',
      confidence: 'medium',
      reason: `coastal-tolerance-match:${tolHit.distDeg ?? 0}`,
    };
  }

  return {
    provinceKey: null,
    provinceName: null,
    source: 'direct',
    confidence: 'none',
    reason: 'no-boundary-match',
  };
}

export interface ResolvedLocationAttribution {
  locationId: string;
  /** 最终确定的国家 ISO 代码（数据库优先；缺省或无效时边界回退；仍无法确定则为 null） */
  countryIso: string | null;
  countryLabel: string | null;
  isChina: boolean;
  isEurope: boolean;
  /** 省级归属（数据库有效 province 优先 → 离线省级边界匹配 → null direct） */
  province: string | null;
  provinceSource: ChinaProvinceSource | null;
  provinceConfidence: ChinaProvinceConfidence | null;
  provinceReason: string | null;
  attributionSource: 'database' | 'boundary-fallback' | 'unassigned';
  /** 数据库国家与坐标多边形是否明显跨国冲突（保留数据库归属与原始坐标，仅用于排除初始视野干扰） */
  hasGeoConflict: boolean;
  coordinateCountryIso: string | null;
  unrecognizedRawCountry: string | null;
}

/**
 * 区域代表组节点（纯展示聚合结构，绝不替代真实 LocationMapCard.id）
 */
export interface RegionGroupNode {
  id: string;
  level: AdminGroupLevel;
  label: string;
  /** 国家 ISO 代码（欧洲合成为 'EUROPE'，中国为 'CN'，其他国家为对应 ISO） */
  countryCode: string;
  country: string;
  province: string | null;
  parentId: string | null;
  childGroupIds: string[];
  directLocationIds: string[];
  /** 本区域全部原始真实地点 UUID（去重、确定性排序，绝不丢失） */
  memberLocationIds: string[];
  /** 不含境外坐标冲突点的正常成员 ID（用于计算合理初始相机范围） */
  inBoundsMemberIds: string[];
  locationCount: number;
  totalJournalCount: number;
  hasSpecial: boolean;
  /** 与正式版 origin/main pickClusterCover 完全一致的代表封面缩略图 */
  coverThumbUrl: string;
  /** 日期变更线安全的 3D 单位球面向量质心（排除境外冲突点） */
  centroidLngLat: [number, number];
  /** 真实子地点分布包围盒（排除境外冲突点） */
  bounds: RegionGeoBounds;
}

export interface AdministrativeHierarchyIndex {
  /** 全球根视角组 ID（含中国整体、欧洲整体及多地点非欧洲国家） */
  worldGroupIds: string[];
  /** 全球根视角直接展示的真实地点 ID（非欧洲单地点国家 + 未归属地点） */
  worldDirectLocationIds: string[];
  /** 全球未归属地点 ID（点击直接开详情，不进入区域浏览） */
  unassignedLocationIds: string[];
  /** 中国省级行政区代表组 ID（只要 >= 1 处真实地点即建卡，含台湾省、新疆维吾尔自治区同等层级） */
  chinaProvinceGroupIds: string[];
  /** 中国总览直显地点 ID（仅含缺失 province 的 direct 地点） */
  chinaDirectLocationIds: string[];
  groupsById: ReadonlyMap<string, RegionGroupNode>;
  locationsById: ReadonlyMap<string, LocationMapCard>;
  attributionById: ReadonlyMap<string, ResolvedLocationAttribution>;
  geoConflicts: readonly GeoAttributionConflict[];
}

export interface RegionCameraTarget {
  center: [number, number];
  zoom: number;
  pitch: number;
}

export function buildCountryGroupId(countryIso: string): string {
  return `region:country:${countryIso.toUpperCase()}`;
}

export function buildChinaProvinceGroupId(canonicalProvince: string): string {
  return `region:province:CN::${canonicalProvince}`;
}

/** 与正式版完全一致的确定性排序：特殊记忆优先 → 已发布手记数降序 → UUID 升序 */
export function sortLocationsDeterministically(
  locations: readonly LocationMapCard[]
): LocationMapCard[] {
  return locations.slice().sort((a, b) => {
    if (a.hasSpecialJournal !== b.hasSpecialJournal) {
      return a.hasSpecialJournal ? -1 : 1;
    }
    if (a.publishedJournalCount !== b.publishedJournalCount) {
      return b.publishedJournalCount - a.publishedJournalCount;
    }
    return a.id.localeCompare(b.id);
  });
}

/** 复用正式版 pickClusterCover 规则：返回排序后首个真实地点的 resolvedThumbUrl */
export function pickRepresentativeCoverThumb(
  members: readonly LocationMapCard[]
): string {
  if (members.length === 0) {
    return FALLBACK_COVER_URL;
  }
  const ordered = sortLocationsDeterministically(members);
  return ordered[0].resolvedThumbUrl || FALLBACK_COVER_URL;
}

/**
 * 计算跨越 ±180° 日期变更线与高纬度均安全的 3D 单位球面向量质心
 * （绝不修改任何原始地点经纬度；对跖点退化时安全回退）
 */
export function computeDateLineSafeCentroid(
  locations: readonly Pick<LocationMapCard, 'lng' | 'lat'>[]
): [number, number] {
  if (locations.length === 0) return [0, 0];
  if (locations.length === 1) return [locations[0].lng, locations[0].lat];

  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let sumSinLng = 0;
  let sumCosLng = 0;
  let sumLat = 0;

  for (const loc of locations) {
    const lngRad = loc.lng * DEG2RAD;
    const latRad = loc.lat * DEG2RAD;
    const cosLat = Math.cos(latRad);
    sumX += cosLat * Math.cos(lngRad);
    sumY += cosLat * Math.sin(lngRad);
    sumZ += Math.sin(latRad);
    sumSinLng += Math.sin(lngRad);
    sumCosLng += Math.cos(lngRad);
    sumLat += loc.lat;
  }

  const norm = Math.hypot(sumX, sumY, sumZ);
  if (norm > 1e-6) {
    const hypXY = Math.hypot(sumX, sumY);
    const lng = hypXY > 1e-8 ? Math.atan2(sumY, sumX) * RAD2DEG : 0;
    const lat = Math.atan2(sumZ, hypXY) * RAD2DEG;
    return [Number(lng.toFixed(5)), Number(lat.toFixed(5))];
  }

  const fallbackLng = Math.atan2(sumSinLng, sumCosLng) * RAD2DEG;
  const fallbackLat = sumLat / locations.length;
  return [Number(fallbackLng.toFixed(5)), Number(fallbackLat.toFixed(5))];
}

/** 计算考虑日期变更线（±180°）的最小经纬度跨度包围盒 */
export function computeDateLineSafeBounds(
  locations: readonly Pick<LocationMapCard, 'lng' | 'lat'>[]
): RegionGeoBounds {
  if (locations.length === 0) {
    return {
      minLng: 0,
      maxLng: 0,
      minLat: 0,
      maxLat: 0,
      lngSpan: 0,
      latSpan: 0,
      crossesAntimeridian: false,
    };
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  const lngs: number[] = [];

  for (const loc of locations) {
    if (loc.lat < minLat) minLat = loc.lat;
    if (loc.lat > maxLat) maxLat = loc.lat;
    const normLng = ((((loc.lng + 180) % 360) + 360) % 360) - 180;
    lngs.push(normLng);
  }

  lngs.sort((a, b) => a - b);
  const directSpan = lngs[lngs.length - 1] - lngs[0];

  let maxGap = 360 - directSpan;
  let maxGapIndex = -1;
  for (let i = 0; i < lngs.length - 1; i += 1) {
    const gap = lngs[i + 1] - lngs[i];
    if (gap > maxGap) {
      maxGap = gap;
      maxGapIndex = i;
    }
  }

  const wrappedSpan = Math.max(0, 360 - maxGap);
  const crossesAntimeridian = maxGapIndex >= 0 && wrappedSpan + 1e-6 < directSpan;

  const minLng = crossesAntimeridian ? lngs[maxGapIndex + 1] : lngs[0];
  const maxLng = crossesAntimeridian ? lngs[maxGapIndex] : lngs[lngs.length - 1];
  const lngSpan = crossesAntimeridian ? wrappedSpan : directSpan;
  const latSpan = Math.max(0, maxLat - minLat);

  return {
    minLng,
    maxLng,
    minLat,
    maxLat,
    lngSpan: Number(lngSpan.toFixed(4)),
    latSpan: Number(latSpan.toFixed(4)),
    crossesAntimeridian,
  };
}

/**
 * 确定性单地点归属判定：
 * - 数据库有效国家字段最高优先，绝不被地理边界覆盖
 * - 数据库国家缺失/无法识别时，仅在边界已加载时使用离线多边形回退
 * - 台湾、新疆、港澳统一归属 CN；台湾/新疆坐标均合法归属 CN，绝不误报跨国冲突
 * - 俄罗斯整体归属欧洲（含亚洲部分坐标）
 * - 中国缺失 province 严格返回 null（direct），绝不从 country 或旧 region 推测
 */
export function resolveLocationAttribution(
  location: LocationMapCard,
  worldBoundaries: CompactBoundaryDataset | null = null,
  chinaBoundaries: CompactBoundaryDataset | null = null
): ResolvedLocationAttribution {
  const dbCountry = normalizeCountry(location.country);
  const coordIso = worldBoundaries
    ? matchCountryIsoAtCoordinate(location.lng, location.lat, worldBoundaries)
    : null;

  let finalIso: string | null = dbCountry.countryIso;
  let finalLabel: string | null = dbCountry.countryLabel;
  let source: ResolvedLocationAttribution['attributionSource'] = 'unassigned';
  let hasGeoConflict = false;

  if (finalIso) {
    source = 'database';
    if (coordIso && coordIso !== finalIso) {
      hasGeoConflict = true;
    }
  } else if (coordIso) {
    const fallbackNorm = normalizeCountry(coordIso);
    finalIso = fallbackNorm.countryIso ?? coordIso;
    finalLabel =
      fallbackNorm.countryLabel ?? ISO_TO_CHINESE_COUNTRY[finalIso] ?? finalIso;
    source = 'boundary-fallback';
  }

  const isChina = finalIso === 'CN';
  const isEurope = isEuropeCountryIso(finalIso);
  // 中国地点执行确定性三级省级归属：数据库有效 province → 离线省级边界匹配 → direct
  const provRes = isChina
    ? resolveChinaProvince(location, chinaBoundaries)
    : null;

  return {
    locationId: location.id,
    countryIso: finalIso,
    countryLabel: finalLabel,
    isChina,
    isEurope,
    province: provRes ? provRes.provinceKey : null,
    provinceSource: provRes ? provRes.source : null,
    provinceConfidence: provRes ? provRes.confidence : null,
    provinceReason: provRes ? provRes.reason : null,
    attributionSource: source,
    hasGeoConflict,
    coordinateCountryIso: coordIso,
    unrecognizedRawCountry: dbCountry.unrecognizedRawCountry,
  };
}

function buildGroupNode(params: {
  id: string;
  level: AdminGroupLevel;
  label: string;
  countryCode: string;
  country: string;
  province: string | null;
  parentId: string | null;
  childGroupIds: string[];
  directLocationIds: string[];
  members: readonly LocationMapCard[];
  attributionById: ReadonlyMap<string, ResolvedLocationAttribution>;
}): RegionGroupNode {
  const ordered = sortLocationsDeterministically(params.members);
  // 初始定位排除境外坐标冲突地点（若全部冲突则回退全量），不移动也不隐藏冲突地点
  const inBoundsMembers = ordered.filter(
    (loc) => !params.attributionById.get(loc.id)?.hasGeoConflict
  );
  const geoMembers = inBoundsMembers.length > 0 ? inBoundsMembers : ordered;

  return {
    id: params.id,
    level: params.level,
    label: params.label,
    countryCode: params.countryCode,
    country: params.country,
    province: params.province,
    parentId: params.parentId,
    childGroupIds: params.childGroupIds,
    directLocationIds: params.directLocationIds,
    memberLocationIds: ordered.map((loc) => loc.id),
    inBoundsMemberIds: geoMembers.map((loc) => loc.id),
    locationCount: ordered.length,
    totalJournalCount: ordered.reduce(
      (sum, loc) => sum + loc.publishedJournalCount,
      0
    ),
    hasSpecial: ordered.some((loc) => loc.hasSpecialJournal),
    coverThumbUrl: pickRepresentativeCoverThumb(ordered),
    centroidLngLat: computeDateLineSafeCentroid(geoMembers),
    bounds: computeDateLineSafeBounds(geoMembers),
  };
}

/**
 * 构建严格符合最终业务规则的全球行政区域层级索引（纯函数，无副作用）：
 * - WORLD：中国 1 张整体卡 + 欧洲 1 张整体卡 + 非欧多地点国家各 1 张卡 + 非欧单地点国家直显 + 未归属地点直显
 * - CHINA_OVERVIEW：中国全部拥有真实地点的省级挂卡（>= 1 处即建卡）+ 缺失 province 的 direct 地点（严禁其他国家）
 * - PROVINCE_DETAIL：仅该省全部真实地点（无城市层、无空间距离聚合）
 * - REGION_DETAIL：欧洲全部真实地点 或 单个非欧洲多地点国家全部真实地点（无下级行政区）
 */
export function buildAdministrativeHierarchy(
  locations: readonly LocationMapCard[],
  worldBoundaries: CompactBoundaryDataset | null = null,
  chinaBoundaries: CompactBoundaryDataset | null = null
): AdministrativeHierarchyIndex {
  const locationsById = new Map<string, LocationMapCard>();
  const attributionById = new Map<string, ResolvedLocationAttribution>();
  const geoConflicts: GeoAttributionConflict[] = [];

  const chinaMembers: LocationMapCard[] = [];
  const chinaByProvince = new Map<string, LocationMapCard[]>();
  const chinaMissingProvince: LocationMapCard[] = [];
  const europeMembers: LocationMapCard[] = [];
  const otherByIso = new Map<string, { label: string; members: LocationMapCard[] }>();
  const unassignedMembers: LocationMapCard[] = [];

  for (const loc of sortLocationsDeterministically(locations)) {
    if (locationsById.has(loc.id)) {
      continue;
    }
    locationsById.set(loc.id, loc);

    const attr = resolveLocationAttribution(loc, worldBoundaries, chinaBoundaries);
    attributionById.set(loc.id, attr);

    if (attr.hasGeoConflict && attr.countryIso && attr.coordinateCountryIso) {
      geoConflicts.push({
        locationId: loc.id,
        locationName: loc.name,
        databaseCountryIso: attr.countryIso,
        coordinateCountryIso: attr.coordinateCountryIso,
        lng: loc.lng,
        lat: loc.lat,
      });
    }

    if (attr.isChina) {
      chinaMembers.push(loc);
      if (attr.province) {
        const list = chinaByProvince.get(attr.province) ?? [];
        list.push(loc);
        chinaByProvince.set(attr.province, list);
      } else {
        chinaMissingProvince.push(loc);
      }
    } else if (attr.isEurope) {
      europeMembers.push(loc);
    } else if (attr.countryIso) {
      const existing = otherByIso.get(attr.countryIso);
      if (existing) {
        existing.members.push(loc);
      } else {
        otherByIso.set(attr.countryIso, {
          label: attr.countryLabel ?? attr.countryIso,
          members: [loc],
        });
      }
    } else {
      unassignedMembers.push(loc);
    }
  }

  const groupsById = new Map<string, RegionGroupNode>();
  const worldGroupIds: string[] = [];
  const worldDirectLocationIds: string[] = [];
  const chinaProvinceGroupIds: string[] = [];
  const chinaDirectLocationIds: string[] = [];

  // 1. 中国整体节点 + 中国省级挂卡（>= 1 处真实地点即建卡）+ 缺失 province 的 direct 节点
  if (chinaMembers.length > 0) {
    const chinaDirectLocs: LocationMapCard[] = [...chinaMissingProvince];
    const sortedProvinceEntries = Array.from(chinaByProvince.entries()).sort(
      ([aName, aList], [bName, bList]) =>
        bList.length - aList.length || aName.localeCompare(bName, 'zh-Hans-CN')
    );

    for (const [provName, provMembers] of sortedProvinceEntries) {
      if (provMembers.length === 0) {
        continue;
      }
      const provId = buildChinaProvinceGroupId(provName);
      chinaProvinceGroupIds.push(provId);
      groupsById.set(
        provId,
        buildGroupNode({
          id: provId,
          level: 'province',
          label: provName,
          countryCode: 'CN',
          country: '中国',
          province: provName,
          parentId: CHINA_GROUP_ID,
          childGroupIds: [],
          directLocationIds: sortLocationsDeterministically(provMembers).map(
            (l) => l.id
          ),
          members: provMembers,
          attributionById,
        })
      );
    }

    const orderedChinaDirect = sortLocationsDeterministically(chinaDirectLocs);
    for (const loc of orderedChinaDirect) {
      chinaDirectLocationIds.push(loc.id);
    }

    worldGroupIds.push(CHINA_GROUP_ID);
    groupsById.set(
      CHINA_GROUP_ID,
      buildGroupNode({
        id: CHINA_GROUP_ID,
        level: 'country',
        label: '中国',
        countryCode: 'CN',
        country: '中国',
        province: null,
        parentId: null,
        childGroupIds: chinaProvinceGroupIds.slice(),
        directLocationIds: chinaDirectLocationIds.slice(),
        members: chinaMembers,
        attributionById,
      })
    );
  }

  // 2. 欧洲整体合成节点（只要有 >= 1 处欧洲地点即合并为一张「欧洲」挂卡，点击直接展示欧洲全部真实地点）
  if (europeMembers.length > 0) {
    worldGroupIds.push(EUROPE_GROUP_ID);
    groupsById.set(
      EUROPE_GROUP_ID,
      buildGroupNode({
        id: EUROPE_GROUP_ID,
        level: 'world',
        label: '欧洲',
        countryCode: 'EUROPE',
        country: '欧洲',
        province: null,
        parentId: null,
        childGroupIds: [],
        directLocationIds: sortLocationsDeterministically(europeMembers).map(
          (l) => l.id
        ),
        members: europeMembers,
        attributionById,
      })
    );
  }

  // 3. 欧洲以外国家：>= 2 处建国家合并挂卡；= 1 处全球直接展示真实地点卡
  const sortedOtherEntries = Array.from(otherByIso.entries()).sort(
    ([, a], [, b]) =>
      b.members.length - a.members.length ||
      a.label.localeCompare(b.label, 'zh-Hans-CN')
  );
  const directCandidates: LocationMapCard[] = [...unassignedMembers];

  for (const [iso, entry] of sortedOtherEntries) {
    if (entry.members.length === 1) {
      directCandidates.push(entry.members[0]);
      continue;
    }
    const groupId = buildCountryGroupId(iso);
    worldGroupIds.push(groupId);
    groupsById.set(
      groupId,
      buildGroupNode({
        id: groupId,
        level: 'country',
        label: entry.label,
        countryCode: iso,
        country: entry.label,
        province: null,
        parentId: null,
        childGroupIds: [],
        directLocationIds: sortLocationsDeterministically(entry.members).map(
          (l) => l.id
        ),
        members: entry.members,
        attributionById,
      })
    );
  }

  for (const loc of sortLocationsDeterministically(directCandidates)) {
    worldDirectLocationIds.push(loc.id);
  }

  return {
    worldGroupIds,
    worldDirectLocationIds,
    unassignedLocationIds: sortLocationsDeterministically(unassignedMembers).map(
      (l) => l.id
    ),
    chinaProvinceGroupIds,
    chinaDirectLocationIds,
    groupsById,
    locationsById,
    attributionById,
    geoConflicts,
  };
}

/** 追溯任意区域组包含的全部原始真实地点（确定性排序） */
export function getOriginalLocationsForGroup(
  index: AdministrativeHierarchyIndex,
  groupId: string
): LocationMapCard[] {
  const group = index.groupsById.get(groupId);
  if (!group) return [];
  return group.memberLocationIds
    .map((id) => index.locationsById.get(id))
    .filter((loc): loc is LocationMapCard => loc !== undefined);
}

/** 基于区域内正常（非境外冲突）真实地点的分布跨度计算平滑定位相机目标（compact 仅在移动端窄屏启用） */
export function computeRegionCameraTarget(
  group: RegionGroupNode,
  isGlobe: boolean,
  maxZoom = 12.5,
  compact = false
): RegionCameraTarget {
  const maxSpan = Math.max(group.bounds.lngSpan, group.bounds.latSpan);
  let targetZoom: number;

  if (maxSpan <= 0.05) {
    targetZoom = 8.4;
  } else if (maxSpan <= 0.4) {
    targetZoom = 7.4;
  } else if (maxSpan <= 1.5) {
    targetZoom = 6.2;
  } else if (maxSpan <= 4.5) {
    targetZoom = 5.3;
  } else if (maxSpan <= 10) {
    targetZoom = 4.6;
  } else if (maxSpan <= 20) {
    targetZoom = 4.1;
  } else if (maxSpan <= 36) {
    targetZoom = 3.7;
  } else {
    targetZoom = 3.35;
  }

  if (group.id === CHINA_GROUP_ID) {
    targetZoom = Math.max(targetZoom, 3.85);
  } else if (group.id === EUROPE_GROUP_ID) {
    targetZoom = Math.max(targetZoom, 3.85);
  } else if (group.level === 'province') {
    targetZoom = Math.max(targetZoom, maxSpan > 12 ? 4.4 : 5.2);
  } else if (group.level === 'country') {
    targetZoom = Math.max(targetZoom, maxSpan > 20 ? 3.8 : 4.5);
  }

  // 仅移动端竖屏（<= 768px）按东西跨度施加窄屏视野补偿，确保整个国家/省份完整收进 390px 屏幕内；桌面端 0 改动
  if (compact) {
    if (group.id === CHINA_GROUP_ID) {
      targetZoom = Math.max(2.6, targetZoom - 1.05);
    } else if (group.id === EUROPE_GROUP_ID) {
      targetZoom = Math.max(2.75, targetZoom - 1.0);
    } else if (group.level === 'country') {
      targetZoom = Math.max(2.7, targetZoom - 0.9);
    } else if (group.level === 'province') {
      const provDelta = maxSpan > 6 ? 0.85 : maxSpan > 1.0 ? 0.5 : 0.4;
      targetZoom = Math.max(3.2, targetZoom - provDelta);
    }
  }

  const minFloor = compact ? 1.5 : 2.2;
  const clampedZoom = Number(
    Math.min(maxZoom, Math.max(minFloor, targetZoom)).toFixed(2)
  );
  const pitch = isGlobe ? (clampedZoom >= 5.5 ? 28 : 33) : 0;

  return {
    center: group.centroidLngLat,
    zoom: clampedZoom,
    pitch,
  };
}
