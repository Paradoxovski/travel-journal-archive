/* 完整地图浏览状态快照与直链三级回退契约（严格对齐 V1.1.1 TD-08，统一 UUID） */

import type { PublicJournalLocationLink } from './domain';

/** 地图图层显隐快照字段 */
export interface MapActiveLayersSnapshot {
  showPhotos: boolean;
  showHybrid: boolean;
  showRoute: boolean;
  showClouds?: boolean;
  showTerrain?: boolean;
}

/** TD-08 完整浏览状态快照（selectedTripId 与 selectedLocationId 严格使用数据库 UUID） */
export interface MapBrowsingSnapshot {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  isGlobe: boolean;
  selectedTripId: string | null;
  selectedLocationId: string | null;
  isAutoRotateEnabled: boolean;
  activeMapLayers: MapActiveLayersSnapshot;
  drawerOpen: boolean;
  drawerExpanded?: boolean;
  searchQuery?: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidNullableUuid(value: unknown): value is string | null {
  if (value === null) {
    return true;
  }
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 校验浏览状态快照是否完整合法（防止损坏/伪造/非 UUID 快照引发地图异常）
 */
export function isValidMapBrowsingSnapshot(
  value: unknown
): value is MapBrowsingSnapshot {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  const center = candidate.center;
  if (
    !Array.isArray(center) ||
    center.length !== 2 ||
    !isFiniteNumber(center[0]) ||
    !isFiniteNumber(center[1]) ||
    center[0] < -180 ||
    center[0] > 180 ||
    center[1] < -90 ||
    center[1] > 90
  ) {
    return false;
  }

  if (
    !isFiniteNumber(candidate.zoom) ||
    candidate.zoom < 0 ||
    candidate.zoom > 22
  ) {
    return false;
  }

  if (
    !isFiniteNumber(candidate.pitch) ||
    candidate.pitch < 0 ||
    candidate.pitch > 85
  ) {
    return false;
  }

  if (!isFiniteNumber(candidate.bearing)) {
    return false;
  }

  if (typeof candidate.isGlobe !== 'boolean') {
    return false;
  }

  if (!isValidNullableUuid(candidate.selectedTripId)) {
    return false;
  }

  if (!isValidNullableUuid(candidate.selectedLocationId)) {
    return false;
  }

  if (typeof candidate.isAutoRotateEnabled !== 'boolean') {
    return false;
  }

  if (typeof candidate.drawerOpen !== 'boolean') {
    return false;
  }

  const layers = candidate.activeMapLayers;
  if (typeof layers !== 'object' || layers === null) {
    return false;
  }

  const layersRecord = layers as Record<string, unknown>;
  if (
    typeof layersRecord.showPhotos !== 'boolean' ||
    typeof layersRecord.showHybrid !== 'boolean' ||
    typeof layersRecord.showRoute !== 'boolean'
  ) {
    return false;
  }

  return true;
}

/**
 * 访客直链打开阅读页且内存中无有效快照时的返回地图三级回退定位：
 * ① 主地点（isPrimary = true）
 * ② 若无主地点则取第一个关联地点（sortOrder ASC, locationId ASC）
 * ③ 若无任何关联地点则返回 null（回到默认全球视图）
 */
export function resolveDirectReturnLocationId(
  links: readonly PublicJournalLocationLink[]
): string | null {
  if (links.length === 0) {
    return null;
  }

  const primary = links.find((link) => link.isPrimary);
  if (primary) {
    return primary.locationId;
  }

  const sorted = links.slice().sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.locationId.localeCompare(b.locationId);
  });

  return sorted[0].locationId;
}
