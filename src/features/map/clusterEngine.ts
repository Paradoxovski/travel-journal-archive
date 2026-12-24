import type { LocationMapCard } from '../../types/domain';

/** 保留导出以兼容既有引用；当前已完全关闭地点聚合，所有有效地点均独立展示 */
export const CLUSTER_EXPAND_ZOOM = 4.2;
export const DEFAULT_CLUSTER_RADIUS_PX = 0;
export const COMPACT_CLUSTER_RADIUS_PX = 0;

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
  /** 在合理最大缩放级别内是否还能通过继续放大拆分成员 */
  canExpandByZoom: boolean;
}

export type MapMarkerRenderItem = SingleLocationMarkerItem | ClusterMarkerItem;

export interface ClusterEngineOptions {
  expandZoom?: number;
  radiusPx?: number;
  /** 手机窄屏使用紧凑半径 */
  compact?: boolean;
  /** 地图最大缩放级别 */
  maxZoom?: number;
  /** 保留可选字段以兼容既有调用签名 */
  adaptiveQuota?: number;
}

/**
 * 无聚合直出模式：
 * - 远景、中景、近景下均不再将任何地点合并为聚合卡
 * - 所有有效地点均以独立照片挂卡输出，重叠交由 markerCollision.ts 的局部避让与分层处理
 */
export function computeMapMarkerItems(
  locations: readonly LocationMapCard[],
  _zoom: number,
  _options: ClusterEngineOptions = {}
): MapMarkerRenderItem[] {
  if (locations.length === 0) {
    return [];
  }

  // 稳定排序（特殊记忆优先 → 手记数降序 → UUID 升序），保证渲染与避让优先级确定性
  const sortedLocations = locations.slice().sort((a, b) => {
    if (a.hasSpecialJournal !== b.hasSpecialJournal) {
      return a.hasSpecialJournal ? -1 : 1;
    }
    if (a.publishedJournalCount !== b.publishedJournalCount) {
      return b.publishedJournalCount - a.publishedJournalCount;
    }
    return a.id.localeCompare(b.id);
  });

  return sortedLocations.map((location) => ({
    kind: 'location',
    id: location.id,
    lnglat: [location.lng, location.lat],
    location,
  }));
}
