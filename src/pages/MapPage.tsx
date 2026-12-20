import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArchivalDirectory } from '../features/archive/ArchivalDirectory';
import { LocationDrawer } from '../features/locations/LocationDrawer';
import { MapCanvas } from '../features/map/MapCanvas';
import { MainMenu } from '../features/navigation/MainMenu';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { archiveRepository } from '../lib/archive';
import { useBrowsingStore } from '../stores/useBrowsingStore';
import type {
  LocationMapCard,
  PublicJournalSummary,
  TripWithStops,
} from '../types/domain';
import type {
  MapCanvasHandle,
  MapInteractionState,
  MapLifecycleStatus,
  MapTileErrorInfo,
} from '../types/map';
import type { MapBrowsingSnapshot } from '../types/snapshot';
import styles from './MapPage.module.css';

/**
 * 公开主入口页面（Task 0.4）
 * - 支持 WebGL：挂载 3D 卫星地球 + 双区暖纸地点档案抽屉 + 右上/右下 Liquid Glass 主菜单 + TD-08 快照恢复
 * - 不支持 WebGL 或初始化失败：绝不挂载 MapLibre，自动降级至纸质 ArchivalDirectory 静态档案目录
 */
export function MapPage() {
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 768px)');
  const mapRef = useRef<MapCanvasHandle | null>(null);

  // 仅在首次挂载时消费一次性快照与直链回退目标，避免重渲染重复消费
  const mountSnapshotRef = useRef<MapBrowsingSnapshot | null | undefined>(
    undefined
  );
  const mountFallbackLocationRef = useRef<string | null | undefined>(undefined);
  if (mountSnapshotRef.current === undefined) {
    mountSnapshotRef.current = useBrowsingStore.getState().consumeSnapshot();
  }
  if (mountFallbackLocationRef.current === undefined) {
    mountFallbackLocationRef.current = useBrowsingStore
      .getState()
      .consumePendingFallbackLocationId();
  }

  const initialSnapshot = mountSnapshotRef.current;

  const [status, setStatus] = useState<MapLifecycleStatus>('initializing');
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [tileNotice, setTileNotice] = useState<string | null>(null);
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [allLocations, setAllLocations] = useState<LocationMapCard[]>([]);
  const [trips, setTrips] = useState<TripWithStops[]>([]);
  const [reducedMotion, setReducedMotion] = useState(false);

  const selectedTripId = useBrowsingStore((s) => s.selectedTripId);
  const selectedLocationId = useBrowsingStore((s) => s.selectedLocationId);
  const drawerOpen = useBrowsingStore((s) => s.drawerOpen);
  const isGlobe = useBrowsingStore((s) => s.isGlobe);
  const isAutoRotateEnabled = useBrowsingStore((s) => s.isAutoRotateEnabled);
  const activeMapLayers = useBrowsingStore((s) => s.activeMapLayers);

  const setSelectedTripId = useBrowsingStore((s) => s.setSelectedTripId);
  const storeSelectLocation = useBrowsingStore((s) => s.selectLocation);
  const closeDrawer = useBrowsingStore((s) => s.closeDrawer);
  const syncFromMapState = useBrowsingStore((s) => s.syncFromMapState);
  const saveSnapshot = useBrowsingStore((s) => s.saveSnapshot);

  const tileErrorCountRef = useRef(0);
  const tileNoticeShownRef = useRef(false);
  const snapshotHydratedRef = useRef(false);
  const fallbackAppliedRef = useRef(false);

  // 若携带有效快照挂载，先将 Store 中的非相机状态与快照对齐
  useEffect(() => {
    if (snapshotHydratedRef.current) {
      return;
    }
    snapshotHydratedRef.current = true;
    const snap = mountSnapshotRef.current;
    if (snap) {
      useBrowsingStore.setState({
        selectedTripId: snap.selectedTripId,
        selectedLocationId: snap.selectedLocationId,
        drawerOpen: snap.drawerOpen,
        isGlobe: snap.isGlobe,
        isAutoRotateEnabled: snap.isAutoRotateEnabled,
        activeMapLayers: { ...snap.activeMapLayers },
      });
    }
  }, []);

  // 加载公开档案馆旅程与地点数据
  useEffect(() => {
    let active = true;

    Promise.all([
      archiveRepository.listLocationMapCards(null),
      archiveRepository.listPublishedTripsWithStops(),
    ])
      .then(([loadedLocations, loadedTrips]) => {
        if (!active) {
          return;
        }
        setAllLocations(loadedLocations);
        setTrips(loadedTrips);
        setArchiveNotice(null);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        const message =
          error instanceof Error ? error.message : '加载公开档案馆数据失败，请稍后重试。';
        console.error('加载公开档案馆数据失败:', error);
        setArchiveNotice(message);
      });

    return () => {
      active = false;
    };
  }, []);

  // 按当前筛选旅程过滤地点（null = 全球视角显示全部地点）
  const visibleLocations = useMemo(() => {
    if (!selectedTripId) {
      return allLocations;
    }
    return allLocations.filter((loc) => loc.tripIds.includes(selectedTripId));
  }, [allLocations, selectedTripId]);

  const selectedLocation = useMemo(() => {
    if (!selectedLocationId) {
      return null;
    }
    return allLocations.find((loc) => loc.id === selectedLocationId) ?? null;
  }, [allLocations, selectedLocationId]);

  // 无快照但存在直链三级回退地点时，待数据与地图就绪后聚焦并打开该地点档案抽屉
  useEffect(() => {
    if (fallbackAppliedRef.current || allLocations.length === 0) {
      return;
    }
    const fallbackId = mountFallbackLocationRef.current;
    if (!fallbackId) {
      fallbackAppliedRef.current = true;
      return;
    }
    if (status === 'ready') {
      fallbackAppliedRef.current = true;
      const focused = mapRef.current?.focusLocationById(fallbackId) ?? false;
      if (focused) {
        storeSelectLocation(fallbackId, true);
      }
    } else if (status === 'webgl-unavailable' || status === 'error') {
      fallbackAppliedRef.current = true;
      if (allLocations.some((loc) => loc.id === fallbackId)) {
        storeSelectLocation(fallbackId, true);
      }
    }
  }, [allLocations, status, storeSelectLocation]);

  const handleStatusChange = useCallback(
    (nextStatus: MapLifecycleStatus, message?: string) => {
      setStatus(nextStatus);
      if (nextStatus === 'error') {
        setFatalError(message ?? '地图引擎初始化失败，已切换至档案目录模式。');
      } else {
        setFatalError(null);
      }
    },
    []
  );

  const handleTileError = useCallback((info: MapTileErrorInfo) => {
    tileErrorCountRef.current += 1;
    if (tileNoticeShownRef.current || tileErrorCountRef.current < 4) {
      return;
    }
    tileNoticeShownRef.current = true;
    const sourceSuffix = info.sourceId ? `（${info.sourceId}）` : '';
    setTileNotice(`部分在线卫星底图暂未加载${sourceSuffix}，地球交互仍可正常使用。`);
  }, []);

  const handleInteractionStateChange = useCallback(
    (nextState: MapInteractionState) => {
      setReducedMotion(nextState.reducedMotion);
      syncFromMapState(nextState);
    },
    [syncFromMapState]
  );

  const handleMapLocationSelect = useCallback(
    (location: LocationMapCard | null) => {
      if (location) {
        storeSelectLocation(location.id, true);
        if (isMobile) {
          setMenuOpen(false);
        }
      } else {
        closeDrawer();
      }
    },
    [storeSelectLocation, closeDrawer, isMobile]
  );

  const handleCloseDrawer = useCallback(() => {
    closeDrawer();
    mapRef.current?.selectLocation(null);
  }, [closeDrawer]);

  const handleSelectTrip = useCallback(
    (tripId: string | null) => {
      setSelectedTripId(tripId);
      setMenuOpen(false);
      // 若当前选中的地点不在新筛选旅程内，自动收起抽屉保持一致
      if (
        tripId &&
        selectedLocationId &&
        !allLocations.some(
          (loc) => loc.id === selectedLocationId && loc.tripIds.includes(tripId)
        )
      ) {
        closeDrawer();
        mapRef.current?.selectLocation(null);
      }
      const targetTrip = tripId
        ? (trips.find((trip) => trip.id === tripId) ?? null)
        : null;
      mapRef.current?.flyToTrip(targetTrip);
    },
    [setSelectedTripId, selectedLocationId, allLocations, closeDrawer, trips]
  );

  const handleMenuSelectLocation = useCallback(
    (location: LocationMapCard) => {
      storeSelectLocation(location.id, true);
      if (status !== 'webgl-unavailable' && status !== 'error') {
        mapRef.current?.focusLocationById(location.id);
      }
    },
    [storeSelectLocation, status]
  );

  const handleToggleGlobe = useCallback(() => {
    mapRef.current?.setProjection(isGlobe ? 'mercator' : 'globe');
  }, [isGlobe]);

  const handleToggleAutoRotate = useCallback(() => {
    mapRef.current?.setAutoRotate(!isAutoRotateEnabled);
  }, [isAutoRotateEnabled]);

  const handleTogglePhotos = useCallback(() => {
    mapRef.current?.setPhotosVisible(!activeMapLayers.showPhotos);
  }, [activeMapLayers.showPhotos]);

  const handleToggleHybrid = useCallback(() => {
    mapRef.current?.setHybridLayerVisible(!activeMapLayers.showHybrid);
  }, [activeMapLayers.showHybrid]);

  const handleToggleRoute = useCallback(() => {
    mapRef.current?.setRouteVisible(!activeMapLayers.showRoute);
  }, [activeMapLayers.showRoute]);

  const handleOpenJournal = useCallback(
    (journal: PublicJournalSummary) => {
      // 离开地图进入阅读页前，完整捕获并保存 TD-08 MapBrowsingSnapshot
      const camera = mapRef.current?.captureCameraView();
      if (camera) {
        saveSnapshot({
          center: camera.center,
          zoom: camera.zoom,
          pitch: camera.pitch,
          bearing: camera.bearing,
          isGlobe,
          selectedTripId,
          selectedLocationId,
          isAutoRotateEnabled,
          activeMapLayers: { ...activeMapLayers },
          drawerOpen,
        });
      }
      navigate(`/journals/${journal.slug}`);
    },
    [
      saveSnapshot,
      isGlobe,
      selectedTripId,
      selectedLocationId,
      isAutoRotateEnabled,
      activeMapLayers,
      drawerOpen,
      navigate,
    ]
  );

  const isFallbackMode = status === 'webgl-unavailable' || status === 'error';

  // 无 WebGL 或渲染上下文失败：直接切换至静态纸质 ArchivalDirectory，不再挂载 MapCanvas
  if (isFallbackMode) {
    return (
      <ArchivalDirectory
        trips={trips}
        locations={allLocations}
        selectedTripId={selectedTripId}
        selectedLocation={selectedLocation}
        drawerOpen={Boolean(drawerOpen && selectedLocation)}
        isMobile={isMobile}
        reasonMessage={
          status === 'error' && fatalError
            ? `地图引擎未能正常运行（${fatalError}）。已自动切换为纸质静态档案目录，您仍可完整浏览全部地点档案与手记。`
            : undefined
        }
        onSelectTrip={(tripId) => {
          setSelectedTripId(tripId);
          closeDrawer();
        }}
        onSelectLocation={(location) => storeSelectLocation(location.id, true)}
        onCloseDrawer={closeDrawer}
        onOpenJournal={handleOpenJournal}
      />
    );
  }

  const isDrawerVisible = Boolean(drawerOpen && selectedLocation);

  return (
    <main className={styles.page}>
      <MapCanvas
        ref={mapRef}
        locations={visibleLocations}
        trips={trips}
        selectedTripId={selectedTripId}
        initialSnapshot={initialSnapshot}
        onStatusChange={handleStatusChange}
        onTileError={handleTileError}
        onInteractionStateChange={handleInteractionStateChange}
        onLocationSelect={handleMapLocationSelect}
      />

      <header className={styles.brandPill}>
        <span className={styles.brandTitle}>旅行手账档案馆</span>
        <span className={styles.brandTag}>
          {isGlobe ? '3D Globe' : '2D Mercator'}
        </span>
      </header>

      {status === 'initializing' ? (
        <div className={styles.statusPill} role="status" aria-live="polite">
          <span className={styles.statusDot} />
          <span>正在初始化 3D 地球…</span>
        </div>
      ) : null}

      {archiveNotice ? (
        <div className={styles.tileNotice} role="alert">
          <span>{archiveNotice}</span>
          <button
            type="button"
            className={styles.tileNoticeClose}
            onClick={() => setArchiveNotice(null)}
            aria-label="关闭档案加载提示"
          >
            知道了
          </button>
        </div>
      ) : tileNotice ? (
        <div className={styles.tileNotice} role="status" aria-live="polite">
          <span>{tileNotice}</span>
          <button
            type="button"
            className={styles.tileNoticeClose}
            onClick={() => setTileNotice(null)}
            aria-label="关闭底图提示"
          >
            知道了
          </button>
        </div>
      ) : null}

      <div
        className={`${styles.controls} ${
          isDrawerVisible ? styles.controlsShifted : ''
        }`}
        aria-label="地图视角控制"
      >
        <button
          type="button"
          className={styles.controlBtn}
          title="放大"
          aria-label="放大地球"
          onClick={() => mapRef.current?.zoomIn()}
        >
          +
        </button>
        <div className={styles.divider} aria-hidden="true" />
        <button
          type="button"
          className={styles.controlBtn}
          title="缩小"
          aria-label="缩小地球"
          onClick={() => mapRef.current?.zoomOut()}
        >
          −
        </button>
        <div className={styles.divider} aria-hidden="true" />
        <button
          type="button"
          className={`${styles.controlBtn} ${styles.controlBtnText}`}
          title="回到默认全球视角"
          aria-label="回到默认全球视角"
          onClick={() => mapRef.current?.resetGlobeView()}
        >
          地球
        </button>
      </div>

      {!isDrawerVisible ? (
        <div className={styles.hintPill}>
          点击地点挂卡打开档案 · 右上菜单切换旅程与图层
        </div>
      ) : null}

      <LocationDrawer
        open={isDrawerVisible}
        location={selectedLocation}
        isMobile={isMobile}
        onClose={handleCloseDrawer}
        onOpenJournal={handleOpenJournal}
      />

      <MainMenu
        open={menuOpen}
        isMobile={isMobile}
        hiddenForSheet={isMobile && isDrawerVisible}
        trips={trips}
        locations={visibleLocations}
        selectedTripId={selectedTripId}
        isGlobe={isGlobe}
        isAutoRotateEnabled={isAutoRotateEnabled}
        reducedMotion={reducedMotion}
        layers={activeMapLayers}
        onToggleOpen={() => setMenuOpen((prev) => !prev)}
        onClose={() => setMenuOpen(false)}
        onSelectTrip={handleSelectTrip}
        onToggleGlobe={handleToggleGlobe}
        onToggleAutoRotate={handleToggleAutoRotate}
        onTogglePhotos={handleTogglePhotos}
        onToggleHybrid={handleToggleHybrid}
        onToggleRoute={handleToggleRoute}
        onSelectLocation={handleMenuSelectLocation}
      />
    </main>
  );
}
