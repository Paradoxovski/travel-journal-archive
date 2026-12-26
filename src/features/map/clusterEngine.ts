import type { LocationMapCard } from '../../types/domain';
import {
  pickRepresentativeCoverThumb,
  sortLocationsDeterministically,
  type RegionGroupNode,
} from './regionHierarchy';

export interface SingleLocationMarkerItem {
  kind: 'location';
  id: string;
  lnglat: [number, number];
  location: LocationMapCard;
}

/**
 * 合并挂卡渲染项（复用正式版 118px 纯白相纸叠层视觉与封面选择规则）：
 * - 在本架构中仅承载行政区域合并挂卡（中国、欧洲、多地点国家、中国多地点省份）
 * - 绝不再在区域内部创建空间距离聚合卡或城市中间层级
 */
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
  canExpandByZoom: boolean;
  /** 关联的行政区域节点（点击后进入对应严格过滤区域浏览状态） */
  regionGroup?: RegionGroupNode;
}

export type MapMarkerRenderItem = SingleLocationMarkerItem | ClusterMarkerItem;

export interface ClusterEngineOptions {
  compact?: boolean;
  maxZoom?: number;
  adaptiveQuota?: number;
}

/** 复用正式版封面选择算法（特殊记忆优先 → 手记数降序 → UUID 升序） */
export function pickClusterCover(members: readonly LocationMapCard[]): string {
  return pickRepresentativeCoverThumb(members);
}

/**
 * 直出回退入口（无空间距离聚合）：
 * 行政区聚合由 regionHierarchy + regionNavigation 在数据过滤阶段严格完成；
 * 进入具体区域后所有真实地点均以独立地点挂卡呈现，重叠完全交由正式版方案 A 碰撞避让处理。
 */
export function computeMapMarkerItems(
  locations: readonly LocationMapCard[],
  _zoom: number,
  _options: ClusterEngineOptions = {}
): MapMarkerRenderItem[] {
  if (locations.length === 0) {
    return [];
  }
  return sortLocationsDeterministically(locations).map((location) => ({
    kind: 'location',
    id: location.id,
    lnglat: [location.lng, location.lat],
    location,
  }));
}
