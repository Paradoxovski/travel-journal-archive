import type { LocationMapCard } from '../../types/domain';
import type { MapRegionNavigationState } from '../../types/map';
import type { MapMarkerRenderItem } from './clusterEngine';
import {
  matchChinaProvinceAtCoordinate,
  matchCountryIsoAtCoordinate,
  type CompactBoundaryDataset,
} from './geoBoundaries';
import {
  buildChinaProvinceGroupId,
  buildCountryGroupId,
  CHINA_GROUP_ID,
  computeRegionCameraTarget,
  EUROPE_GROUP_ID,
  getOriginalLocationsForGroup,
  type AdministrativeHierarchyIndex,
  type RegionGroupNode,
} from './regionHierarchy';
import { isEuropeCountryIso } from './regionNormalization';

export type RegionNavMode =
  | 'WORLD'
  | 'CHINA_OVERVIEW'
  | 'PROVINCE_DETAIL'
  | 'REGION_DETAIL';

export type RegionNavState =
  | { mode: 'WORLD' }
  | { mode: 'CHINA_OVERVIEW' }
  | {
      mode: 'PROVINCE_DETAIL';
      provinceKey: string;
      provinceLabel: string;
      groupId: string;
    }
  | {
      mode: 'REGION_DETAIL';
      /** 'EUROPE' 或标准 ISO 3166-1 alpha-2（如 'JP'、'TR'） */
      target: 'EUROPE' | string;
      label: string;
      groupId: string;
    };

export interface RegionCameraSnapshot {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  isGlobe: boolean;
  isAutoRotateEnabled: boolean;
}

export interface CameraStackEntry {
  fromState: RegionNavState;
  snapshot: RegionCameraSnapshot;
  enteredAtZoom: number;
  enterThresholdZoom: number;
  exitThresholdZoom: number;
}

export interface AutoZoomThresholds {
  /** 动态进入阈值（随区域地理跨度自适应） */
  enterZoom: number;
  /** 动态退出阈值（严格低于进入阈值，保留安全滞回差防止抖动） */
  exitZoom: number;
}

/** 经本地实测可微调的自动进退滞回参数（初始实验基准） */
export const AUTO_ZOOM_STABLE_DELAY_MS = 320;
export const AUTO_ZOOM_HYSTERESIS_GAP = 0.62;
export const WORLD_AUTO_ENTER_MIN_ZOOM = 3.55;

export function createWorldNavState(): RegionNavState {
  return { mode: 'WORLD' };
}

export function isSameNavState(a: RegionNavState, b: RegionNavState): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode === 'PROVINCE_DETAIL' && b.mode === 'PROVINCE_DETAIL') {
    return a.groupId === b.groupId;
  }
  if (a.mode === 'REGION_DETAIL' && b.mode === 'REGION_DETAIL') {
    return a.groupId === b.groupId;
  }
  return true;
}

/** 根据点击或自动命中的区域组构建下一个导航状态 */
export function buildNavStateForGroup(group: RegionGroupNode): RegionNavState {
  if (group.id === CHINA_GROUP_ID) {
    return { mode: 'CHINA_OVERVIEW' };
  }
  if (group.id === EUROPE_GROUP_ID) {
    return {
      mode: 'REGION_DETAIL',
      target: 'EUROPE',
      label: '欧洲',
      groupId: EUROPE_GROUP_ID,
    };
  }
  if (group.level === 'province' && group.province) {
    return {
      mode: 'PROVINCE_DETAIL',
      provinceKey: group.province,
      provinceLabel: group.label,
      groupId: group.id,
    };
  }
  return {
    mode: 'REGION_DETAIL',
    target: group.countryCode,
    label: group.label,
    groupId: group.id,
  };
}

/** 获取当前状态的父级状态（中国省 → 中国总览 → 全球；欧洲/国家 → 全球） */
export function getParentNavState(state: RegionNavState): RegionNavState {
  if (state.mode === 'PROVINCE_DETAIL') {
    return { mode: 'CHINA_OVERVIEW' };
  }
  return { mode: 'WORLD' };
}

/** 返回左上角轻量返回按钮文案（§12.1：仅内部浏览态显示） */
export function getBackButtonLabel(state: RegionNavState): string | null {
  if (state.mode === 'WORLD') return null;
  if (state.mode === 'CHINA_OVERVIEW') return '中国';
  if (state.mode === 'PROVINCE_DETAIL') return `中国 · ${state.provinceLabel}`;
  return state.label;
}

/** 转为 UI 消费的轻量 MapRegionNavigationState 快照 */
export function buildUiRegionNavigationState(
  state: RegionNavState,
  index: AdministrativeHierarchyIndex
): MapRegionNavigationState {
  if (state.mode === 'WORLD') {
    return {
      mode: 'WORLD',
      activeRegionId: null,
      activeLevel: 'world',
      breadcrumb: [],
      canGoBack: false,
      backLabel: null,
    };
  }

  if (state.mode === 'CHINA_OVERVIEW') {
    const cn = index.groupsById.get(CHINA_GROUP_ID);
    return {
      mode: 'CHINA_OVERVIEW',
      activeRegionId: CHINA_GROUP_ID,
      activeLevel: 'country',
      breadcrumb: cn
        ? [
            {
              id: cn.id,
              level: 'country',
              label: cn.label,
              locationCount: cn.locationCount,
            },
          ]
        : [],
      canGoBack: true,
      backLabel: '中国',
    };
  }

  if (state.mode === 'PROVINCE_DETAIL') {
    const cn = index.groupsById.get(CHINA_GROUP_ID);
    const prov = index.groupsById.get(state.groupId);
    const crumbs: MapRegionNavigationState['breadcrumb'] = [];
    if (cn) {
      crumbs.push({
        id: cn.id,
        level: 'country',
        label: cn.label,
        locationCount: cn.locationCount,
      });
    }
    if (prov) {
      crumbs.push({
        id: prov.id,
        level: 'province',
        label: prov.label,
        locationCount: prov.locationCount,
      });
    }
    return {
      mode: 'PROVINCE_DETAIL',
      activeRegionId: state.groupId,
      activeLevel: 'province',
      breadcrumb: crumbs,
      canGoBack: true,
      backLabel: `中国 · ${state.provinceLabel}`,
    };
  }

  const grp = index.groupsById.get(state.groupId);
  return {
    mode: 'REGION_DETAIL',
    activeRegionId: state.groupId,
    activeLevel: state.target === 'EUROPE' ? 'world' : 'country',
    breadcrumb: grp
      ? [
          {
            id: grp.id,
            level: state.target === 'EUROPE' ? 'world' : 'country',
            label: grp.label,
            locationCount: grp.locationCount,
          },
        ]
      : [],
    canGoBack: true,
    backLabel: state.label,
  };
}

/**
 * 区域严格数据过滤核心（§10 严格区域隔离）：
 * - 先依据 RegionNavState 过滤数据集，再将输出传给 MarkerManager
 * - 绝不把其他国家/省份的地点送入 MarkerManager 创建 DOM
 * - 同一真实地点在当前层级严格有且仅有 1 个展示入口
 */
export function buildScopedRenderItemsForNavState(
  index: AdministrativeHierarchyIndex,
  state: RegionNavState
): {
  renderItems: MapMarkerRenderItem[];
  expectedLocationIds: string[];
} {
  const renderItems: MapMarkerRenderItem[] = [];
  const emittedIds = new Set<string>();

  const pushGroupAsFormalClusterCard = (group: RegionGroupNode) => {
    renderItems.push({
      kind: 'cluster',
      id: group.id,
      lnglat: group.centroidLngLat,
      label: group.label,
      locationCount: group.locationCount,
      totalJournalCount: group.totalJournalCount,
      hasSpecial: group.hasSpecial,
      coverThumbUrl: group.coverThumbUrl,
      memberLocationIds: group.memberLocationIds.slice(),
      expandZoom: computeRegionCameraTarget(group, true).zoom,
      canExpandByZoom: true,
      regionGroup: group,
    });
    for (const mid of group.memberLocationIds) {
      emittedIds.add(mid);
    }
  };

  const pushSingleLocation = (loc: LocationMapCard) => {
    if (emittedIds.has(loc.id)) return;
    emittedIds.add(loc.id);
    renderItems.push({
      kind: 'location',
      id: loc.id,
      lnglat: [loc.lng, loc.lat],
      location: loc,
    });
  };

  if (state.mode === 'WORLD') {
    for (const groupId of index.worldGroupIds) {
      const grp = index.groupsById.get(groupId);
      if (grp && grp.locationCount > 0) {
        pushGroupAsFormalClusterCard(grp);
      }
    }
    for (const locId of index.worldDirectLocationIds) {
      const loc = index.locationsById.get(locId);
      if (loc) pushSingleLocation(loc);
    }
    return {
      renderItems,
      expectedLocationIds: Array.from(emittedIds),
    };
  }

  if (state.mode === 'CHINA_OVERVIEW') {
    for (const provId of index.chinaProvinceGroupIds) {
      const provGrp = index.groupsById.get(provId);
      if (provGrp && provGrp.locationCount >= 1) {
        pushGroupAsFormalClusterCard(provGrp);
      }
    }
    for (const locId of index.chinaDirectLocationIds) {
      const loc = index.locationsById.get(locId);
      if (loc) pushSingleLocation(loc);
    }
    return {
      renderItems,
      expectedLocationIds: Array.from(emittedIds),
    };
  }

  // PROVINCE_DETAIL 与 REGION_DETAIL（欧洲 / 单个非欧洲多地点国家）：
  // 严格只输出当前区域内全部真实地点，零城市层、零空间聚合层、零其他区域地点！
  const group = index.groupsById.get(state.groupId);
  if (!group) {
    return buildScopedRenderItemsForNavState(index, { mode: 'WORLD' });
  }
  for (const loc of getOriginalLocationsForGroup(index, group.id)) {
    pushSingleLocation(loc);
  }
  return {
    renderItems,
    expectedLocationIds: Array.from(emittedIds),
  };
}

/** 校验当前导航状态在新数据集下是否仍然有效，无效时安全回退最近合法父级 */
export function reconcileNavStateWithIndex(
  state: RegionNavState,
  index: AdministrativeHierarchyIndex
): RegionNavState {
  if (state.mode === 'WORLD') return state;
  if (state.mode === 'CHINA_OVERVIEW') {
    return index.groupsById.has(CHINA_GROUP_ID) ? state : { mode: 'WORLD' };
  }
  if (state.mode === 'PROVINCE_DETAIL') {
    const prov = index.groupsById.get(state.groupId);
    if (prov && prov.locationCount >= 1) return state;
    return index.groupsById.has(CHINA_GROUP_ID)
      ? { mode: 'CHINA_OVERVIEW' }
      : { mode: 'WORLD' };
  }
  const grp = index.groupsById.get(state.groupId);
  return grp && grp.locationCount > 0 ? state : { mode: 'WORLD' };
}

/** 依据区域地理分布跨度动态计算自动进入阈值与退出阈值（严格带滞回差；compact 适配移动端窄屏缩放） */
export function computeAutoZoomThresholds(
  group: RegionGroupNode,
  isGlobe: boolean,
  enteredFromZoom?: number,
  compact = false
): AutoZoomThresholds {
  const fitZoom = computeRegionCameraTarget(group, isGlobe, 12.5, compact).zoom;
  let enterZoom: number;

  if (group.id === CHINA_GROUP_ID) {
    enterZoom = compact ? 2.65 : 3.6;
  } else if (group.id === EUROPE_GROUP_ID) {
    enterZoom = compact ? 2.85 : 3.7;
  } else if (group.level === 'province') {
    // 省级进入阈值必须显著高于中国总览进入阈值，杜绝从全球直跳进省
    enterZoom = compact
      ? Number(Math.max(3.85, Math.min(5.2, fitZoom - 0.35)).toFixed(2))
      : Number(Math.max(4.75, Math.min(6.2, fitZoom - 0.35)).toFixed(2));
  } else {
    // 非欧洲多地点国家：大国阈值略低、小国阈值略高
    enterZoom = compact
      ? Number(Math.max(3.0, Math.min(4.4, fitZoom - 0.35)).toFixed(2))
      : Number(Math.max(3.75, Math.min(5.2, fitZoom - 0.45)).toFixed(2));
  }

  let exitZoom: number;
  if (compact) {
    if (group.level === 'province') {
      // 移动端省份回中国总览：留足滞回缓冲，避免刚进入省就误退
      exitZoom = Number(
        Math.max(3.05, Math.min(3.85, fitZoom - 0.85)).toFixed(2)
      );
    } else {
      // 移动端国家/中国总览/欧洲回全球：缩小至 <= 1.95 自动恢复全球视图（默认全球 1.65，中国总览 2.80）
      exitZoom = 1.95;
    }
  } else {
    const baseExit = enterZoom - AUTO_ZOOM_HYSTERESIS_GAP;
    const fromCap =
      typeof enteredFromZoom === 'number'
        ? Math.max(2.4, enteredFromZoom + 0.15)
        : baseExit;
    exitZoom = Number(
      Math.max(2.35, Math.min(baseExit, fromCap)).toFixed(2)
    );
  }

  return { enterZoom, exitZoom };
}

/**
 * 评估用户在相机稳定后是否应自动缩放进入下一区域层级（§11.2 – §11.5）：
 * - WORLD → 仅允许进入 CHINA_OVERVIEW / EUROPE / 非欧洲多地点国家（严禁直跳进省）
 * - CHINA_OVERVIEW → 允许进入任何具备 >= 1 处显式 province 地点的中国省份（含单地点省）
 * - REGION_DETAIL（欧洲 / 单国）与 PROVINCE_DETAIL → 永久禁止继续自动下钻！
 * - 海洋或边界模糊无法命中时返回 null
 */
export function evaluateAutoEnterTarget(params: {
  state: RegionNavState;
  index: AdministrativeHierarchyIndex;
  centerLngLat: [number, number];
  zoom: number;
  isGlobe: boolean;
  worldBoundaries: CompactBoundaryDataset | null;
  chinaBoundaries: CompactBoundaryDataset | null;
}): { group: RegionGroupNode; thresholds: AutoZoomThresholds } | null {
  const {
    state,
    index,
    centerLngLat,
    zoom,
    isGlobe,
    worldBoundaries,
    chinaBoundaries,
  } = params;

  // 欧洲内部、非欧单国内部、中国省份内部均不产生任何更深层级自动下钻
  if (state.mode === 'REGION_DETAIL' || state.mode === 'PROVINCE_DETAIL') {
    return null;
  }

  if (state.mode === 'WORLD') {
    if (zoom < WORLD_AUTO_ENTER_MIN_ZOOM || !worldBoundaries) {
      return null;
    }
    // 严格精确命中多边形（沿海缓冲缩至 0.04° 防公海与国界模糊误触）
    const hitIso = matchCountryIsoAtCoordinate(
      centerLngLat[0],
      centerLngLat[1],
      worldBoundaries,
      0.04
    );
    if (!hitIso) return null;

    let targetGroup: RegionGroupNode | undefined;
    if (hitIso === 'CN') {
      targetGroup = index.groupsById.get(CHINA_GROUP_ID);
    } else if (isEuropeCountryIso(hitIso)) {
      targetGroup = index.groupsById.get(EUROPE_GROUP_ID);
    } else {
      targetGroup = index.groupsById.get(buildCountryGroupId(hitIso));
    }

    if (!targetGroup || targetGroup.locationCount === 0) {
      return null;
    }
    const thresholds = computeAutoZoomThresholds(targetGroup, isGlobe);
    if (zoom >= thresholds.enterZoom) {
      return { group: targetGroup, thresholds };
    }
    return null;
  }

  // CHINA_OVERVIEW：继续放大到某个多地点中国省份时进入 PROVINCE_DETAIL
  if (state.mode === 'CHINA_OVERVIEW') {
    if (!chinaBoundaries || index.chinaProvinceGroupIds.length === 0) {
      return null;
    }
    const hitProv = matchChinaProvinceAtCoordinate(
      centerLngLat[0],
      centerLngLat[1],
      chinaBoundaries,
      0.03
    );
    if (!hitProv) return null;

    const provGroup = index.groupsById.get(buildChinaProvinceGroupId(hitProv));
    // 只要具备 >= 1 处真实地点即允许进入省份详情（缺失 province 仍为 direct 不误入）
    if (!provGroup || provGroup.locationCount < 1) {
      return null;
    }
    const thresholds = computeAutoZoomThresholds(provGroup, isGlobe);
    if (zoom >= thresholds.enterZoom) {
      return { group: provGroup, thresholds };
    }
  }

  return null;
}

/**
 * 评估用户主动缩小后应自动返回的最终目标层级（支持一次大幅缩小跨两级连续退回）
 */
export function evaluateAutoExitSteps(params: {
  state: RegionNavState;
  index: AdministrativeHierarchyIndex;
  zoom: number;
  isGlobe: boolean;
  cameraStack: readonly CameraStackEntry[];
  compact?: boolean;
}): { nextState: RegionNavState; popCount: number } | null {
  let cursorState = params.state;
  let stackIdx = params.cameraStack.length - 1;
  let popCount = 0;
  const compact = Boolean(params.compact);

  while (cursorState.mode !== 'WORLD') {
    const groupId =
      cursorState.mode === 'CHINA_OVERVIEW'
        ? CHINA_GROUP_ID
        : cursorState.groupId;
    const grp = params.index.groupsById.get(groupId);
    const stackEntry = stackIdx >= 0 ? params.cameraStack[stackIdx] : undefined;
    const computedExit = grp
      ? computeAutoZoomThresholds(grp, params.isGlobe, undefined, compact).exitZoom
      : compact
        ? 1.95
        : 2.7;
    const exitZoom = stackEntry?.exitThresholdZoom ?? computedExit;

    if (params.zoom > exitZoom) {
      break;
    }

    cursorState = getParentNavState(cursorState);
    if (stackIdx >= 0) {
      stackIdx -= 1;
      popCount += 1;
    }
  }

  if (isSameNavState(cursorState, params.state)) {
    return null;
  }
  return { nextState: cursorState, popCount };
}

/** 根据真实地点 UUID 解析聚焦该地点时必须处于的合法浏览状态（用于搜索、画廊揭晓、直链回退） */
export function resolveTargetNavStateForLocation(
  index: AdministrativeHierarchyIndex,
  locationId: string
): RegionNavState {
  const attr = index.attributionById.get(locationId);
  if (!attr) return { mode: 'WORLD' };

  if (attr.isChina) {
    if (attr.province) {
      const provId = buildChinaProvinceGroupId(attr.province);
      const provGrp = index.groupsById.get(provId);
      if (provGrp && provGrp.locationCount >= 1) {
        return {
          mode: 'PROVINCE_DETAIL',
          provinceKey: attr.province,
          provinceLabel: provGrp.label,
          groupId: provId,
        };
      }
    }
    return { mode: 'CHINA_OVERVIEW' };
  }

  if (attr.isEurope) {
    return {
      mode: 'REGION_DETAIL',
      target: 'EUROPE',
      label: '欧洲',
      groupId: EUROPE_GROUP_ID,
    };
  }

  if (attr.countryIso) {
    const grpId = buildCountryGroupId(attr.countryIso);
    const grp = index.groupsById.get(grpId);
    if (grp && grp.locationCount >= 2) {
      return {
        mode: 'REGION_DETAIL',
        target: attr.countryIso,
        label: grp.label,
        groupId: grpId,
      };
    }
  }

  // 非欧洲单地点国家或未归属地点：全球视角即可直接展示
  return { mode: 'WORLD' };
}
