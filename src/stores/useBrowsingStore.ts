import { create } from 'zustand';
import type { MapInteractionState } from '../types/map';
import {
  isValidMapBrowsingSnapshot,
  type MapActiveLayersSnapshot,
  type MapBrowsingSnapshot,
} from '../types/snapshot';

interface BrowsingStoreState {
  /** 当前筛选旅程 ID（严格 UUID，null = 全球视角） */
  selectedTripId: string | null;
  /** 当前选中地点 ID（严格 UUID） */
  selectedLocationId: string | null;
  /** 地点档案抽屉是否展开 */
  drawerOpen: boolean;
  /** 右侧地点档案抽屉是否处于展宽放大态 */
  drawerExpanded: boolean;
  /** 左侧菜单持久化搜索词（返回地图时恢复） */
  searchQuery: string;
  /** 是否处于 3D Globe 投影 */
  isGlobe: boolean;
  /** 地球慢速自转开关 */
  isAutoRotateEnabled: boolean;
  /** 图层显隐状态 */
  activeMapLayers: MapActiveLayersSnapshot;
  /** 是否已从地球封面进入档案馆主体视图 */
  hasEnteredArchive: boolean;
  /** 离开地图前往阅读页前暂存的一次性浏览快照 */
  snapshot: MapBrowsingSnapshot | null;
  /** 无快照（直链访问或快照失效）返回地图时的回退聚焦地点 UUID */
  pendingFallbackLocationId: string | null;

  setHasEnteredArchive: (entered: boolean) => void;
  setSelectedTripId: (tripId: string | null) => void;
  selectLocation: (locationId: string | null, openDrawer?: boolean) => void;
  setDrawerExpanded: (expanded: boolean) => void;
  setSearchQuery: (query: string) => void;
  closeDrawer: () => void;
  setIsGlobe: (isGlobe: boolean) => void;
  setAutoRotateEnabled: (enabled: boolean) => void;
  setLayerVisibility: (patch: Partial<MapActiveLayersSnapshot>) => void;
  syncFromMapState: (state: MapInteractionState) => void;
  saveSnapshot: (candidate: unknown) => boolean;
  peekValidSnapshot: () => MapBrowsingSnapshot | null;
  consumeSnapshot: () => MapBrowsingSnapshot | null;
  setPendingFallbackLocationId: (locationId: string | null) => void;
  consumePendingFallbackLocationId: () => string | null;
  resetToGlobalView: () => void;
}

const DEFAULT_LAYERS: MapActiveLayersSnapshot = {
  showPhotos: true,
  showHybrid: true,
  showRoute: true,
  showClouds: true,
  showTerrain: false,
};

/**
 * 全局轻量浏览状态 Store（Zustand）
 * 仅管理跨页面保留的 UUID 级浏览状态与 TD-08 一次性快照，绝不在拖拽/缩放每帧同步相机坐标
 */
export const useBrowsingStore = create<BrowsingStoreState>((set, get) => ({
  selectedTripId: null,
  selectedLocationId: null,
  drawerOpen: false,
  drawerExpanded: false,
  searchQuery: '',
  isGlobe: true,
  isAutoRotateEnabled: true,
  activeMapLayers: { ...DEFAULT_LAYERS },
  hasEnteredArchive: false,
  snapshot: null,
  pendingFallbackLocationId: null,

  setHasEnteredArchive(entered) {
    set({ hasEnteredArchive: entered });
  },

  setSelectedTripId(tripId) {
    set({ selectedTripId: tripId });
  },

  selectLocation(locationId, openDrawer = Boolean(locationId)) {
    set((state) => ({
      selectedLocationId: locationId,
      drawerOpen: Boolean(locationId) && openDrawer,
      drawerExpanded: Boolean(locationId) && openDrawer ? state.drawerExpanded : false,
    }));
  },

  setDrawerExpanded(expanded) {
    set({ drawerExpanded: expanded });
  },

  setSearchQuery(query) {
    set({ searchQuery: query });
  },

  closeDrawer() {
    set({ drawerOpen: false, drawerExpanded: false, selectedLocationId: null });
  },

  setIsGlobe(isGlobe) {
    set((state) => ({
      isGlobe,
      isAutoRotateEnabled: isGlobe ? state.isAutoRotateEnabled : false,
    }));
  },

  setAutoRotateEnabled(enabled) {
    set({ isAutoRotateEnabled: enabled });
  },

  setLayerVisibility(patch) {
    set((state) => ({
      activeMapLayers: {
        ...state.activeMapLayers,
        ...patch,
      },
    }));
  },

  syncFromMapState(mapState) {
    set({
      isGlobe: mapState.projection === 'globe',
      isAutoRotateEnabled: mapState.isAutoRotateEnabled,
      selectedLocationId: mapState.selectedLocationId,
      activeMapLayers: { ...mapState.layers },
    });
  },

  saveSnapshot(candidate) {
    if (!isValidMapBrowsingSnapshot(candidate)) {
      return false;
    }
    set({
      snapshot: {
        ...candidate,
        center: [candidate.center[0], candidate.center[1]],
        activeMapLayers: { ...candidate.activeMapLayers },
      },
    });
    return true;
  },

  peekValidSnapshot() {
    const current = get().snapshot;
    return isValidMapBrowsingSnapshot(current) ? current : null;
  },

  consumeSnapshot() {
    const current = get().snapshot;
    if (current === null) {
      return null;
    }
    set({ snapshot: null });
    return isValidMapBrowsingSnapshot(current) ? current : null;
  },

  setPendingFallbackLocationId(locationId) {
    set({ pendingFallbackLocationId: locationId });
  },

  consumePendingFallbackLocationId() {
    const current = get().pendingFallbackLocationId;
    if (current === null) {
      return null;
    }
    set({ pendingFallbackLocationId: null });
    return current;
  },

  resetToGlobalView() {
    set({
      selectedTripId: null,
      selectedLocationId: null,
      drawerOpen: false,
    });
  },
}));
