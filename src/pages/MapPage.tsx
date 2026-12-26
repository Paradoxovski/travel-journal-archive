import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { GlassMenuButton } from '../components/GlassMenuButton';
import { PublicAccountDock } from '../features/account/PublicAccountDock';
import { ArchivalDirectory } from '../features/archive/ArchivalDirectory';
import { GlobeCoverOverlay } from '../features/cover/GlobeCoverOverlay';
import { IntroPreloader } from '../features/cover/IntroPreloader';
import {
  TravelGalleryPanel,
  type GalleryScrollMemory,
} from '../features/gallery/TravelGalleryPanel';
import { LocationDrawer } from '../features/locations/LocationDrawer';
import type { ClusterMarkerItem } from '../features/map/clusterEngine';
import { MapCanvas } from '../features/map/MapCanvas';
import { MainMenu } from '../features/navigation/MainMenu';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { archiveRepository } from '../lib/archive';
import { useBrowsingStore } from '../stores/useBrowsingStore';
import {
  useTransitionStore,
  type JournalExpandSourceRect,
} from '../stores/useTransitionStore';
import type {
  LocationMapCard,
  PublicGalleryPhoto,
  PublicJournalQuote,
  PublicJournalSearchItem,
  PublicJournalSummary,
  TripWithStops,
} from '../types/domain';
import type {
  MapCanvasHandle,
  MapInteractionState,
  MapLifecycleStatus,
  MapPreloadProgress,
  MapRegionNavigationState,
  MapTileErrorInfo,
  ScreenObstacleRect,
} from '../types/map';
import type { MapBrowsingSnapshot } from '../types/snapshot';
import styles from './MapPage.module.css';

/**
 * 公开主入口页面（全盛姿态三元空间架构）
 * - 左：全高度（100dvh）深空烟灰 Liquid Glass 导航菜单
 * - 中：动态星空 + 程序化云层 + 非阻塞 DEM + 单实例 MapLibre 3D 地球
 * - 右：浅象牙画廊地点档案窗（正常态 / 左侧中点独立放大态 / 点击手记 FLIP 全屏转场）
 * - 移动端：左上菜单 + 左下缩放条（彻底空出右下角 Netlify 标识）+ 双段 Bottom Sheet
 */
export function MapPage() {
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 768px)');
  const isCompactDesktop = useMediaQuery('(max-width: 1279px)');
  const mapRef = useRef<MapCanvasHandle | null>(null);
  const leftDrawerRef = useRef<HTMLElement | null>(null);
  const galleryPanelRef = useRef<HTMLElement | null>(null);
  const rightDrawerRef = useRef<HTMLElement | null>(null);
  const clusterPickerRef = useRef<HTMLElement | null>(null);
  const regionNavRef = useRef<HTMLElement | null>(null);
  const bottomDockRef = useRef<HTMLDivElement | null>(null);
  const galleryScrollMemoryRef = useRef<GalleryScrollMemory>({
    desktopTop: 0,
    mobileLeft: 0,
    activeIndex: 0,
  });
  const revealDrawerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuPanelId = useId();

  // 仅首次挂载消费一次性快照与直链回退目标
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
  const shouldStartWithIntro =
    !initialSnapshot &&
    !mountFallbackLocationRef.current &&
    !useBrowsingStore.getState().hasEnteredArchive;

  const [introActive, setIntroActive] = useState(shouldStartWithIntro);
  const [status, setStatus] = useState<MapLifecycleStatus>('initializing');
  const [dataLoaded, setDataLoaded] = useState(false);
  const [introOverlayPending, setIntroOverlayPending] = useState(shouldStartWithIntro);
  const [preloadState, setPreloadState] = useState<MapPreloadProgress>({
    progress: shouldStartWithIntro ? 8 : 100,
    stage: '正在初始化 WebGL 3D 卫星引擎…',
    ready: !shouldStartWithIntro,
  });
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [tileNotice, setTileNotice] = useState<string | null>(null);
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const [archiveReloadSeq, setArchiveReloadSeq] = useState(0);
  const [archiveRetrying, setArchiveRetrying] = useState(false);
  const [regionNav, setRegionNav] = useState<MapRegionNavigationState>({
    mode: 'WORLD',
    activeRegionId: null,
    activeLevel: 'world',
    breadcrumb: [],
    canGoBack: false,
    backLabel: null,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  // 需求约定：进入地球后旅图画廊默认保持收起状态（按钮旁持续轮播真实照片渐显渐隐提示）
  const [galleryCollapsed, setGalleryCollapsed] = useState(true);
  const [activeCluster, setActiveCluster] = useState<ClusterMarkerItem | null>(null);
  const [galleryPhotos, setGalleryPhotos] = useState<PublicGalleryPhoto[]>([]);
  const [allLocations, setAllLocations] = useState<LocationMapCard[]>([]);
  const [allJournals, setAllJournals] = useState<PublicJournalSearchItem[]>([]);
  const [journalQuotes, setJournalQuotes] = useState<PublicJournalQuote[]>([]);
  const [trips, setTrips] = useState<TripWithStops[]>([]);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [terrainAvailable, setTerrainAvailable] = useState(false);
  const [cloudsAvailable, setCloudsAvailable] = useState(true);
  const [currentZoom, setCurrentZoom] = useState(2.55);

  const selectedTripId = useBrowsingStore((s) => s.selectedTripId);
  const selectedLocationId = useBrowsingStore((s) => s.selectedLocationId);
  const drawerOpen = useBrowsingStore((s) => s.drawerOpen);
  const drawerExpanded = useBrowsingStore((s) => s.drawerExpanded);
  const searchQuery = useBrowsingStore((s) => s.searchQuery);
  const isGlobe = useBrowsingStore((s) => s.isGlobe);
  const isAutoRotateEnabled = useBrowsingStore((s) => s.isAutoRotateEnabled);
  const activeMapLayers = useBrowsingStore((s) => s.activeMapLayers);
  const hasEnteredArchive = useBrowsingStore((s) => s.hasEnteredArchive);

  const setHasEnteredArchive = useBrowsingStore((s) => s.setHasEnteredArchive);
  const setSelectedTripId = useBrowsingStore((s) => s.setSelectedTripId);
  const storeSelectLocation = useBrowsingStore((s) => s.selectLocation);
  const setDrawerExpanded = useBrowsingStore((s) => s.setDrawerExpanded);
  const setSearchQuery = useBrowsingStore((s) => s.setSearchQuery);
  const closeDrawer = useBrowsingStore((s) => s.closeDrawer);
  const syncFromMapState = useBrowsingStore((s) => s.syncFromMapState);
  const saveSnapshot = useBrowsingStore((s) => s.saveSnapshot);
  const startJournalExpand = useTransitionStore((s) => s.startJournalExpand);

  const tileErrorCountRef = useRef(0);
  const tileNoticeShownRef = useRef(false);
  const snapshotHydratedRef = useRef(false);
  const fallbackAppliedRef = useRef(false);

  // 若携带有效快照或直链回退目标挂载，跳过封面直接还原现场
  useEffect(() => {
    if (snapshotHydratedRef.current) {
      return;
    }
    snapshotHydratedRef.current = true;
    const snap = mountSnapshotRef.current;
    const fallbackId = mountFallbackLocationRef.current;
    if (snap) {
      useBrowsingStore.setState({
        selectedTripId: snap.selectedTripId,
        selectedLocationId: snap.selectedLocationId,
        drawerOpen: snap.drawerOpen,
        drawerExpanded: Boolean(snap.drawerExpanded),
        searchQuery: snap.searchQuery ?? '',
        isGlobe: snap.isGlobe,
        isAutoRotateEnabled: snap.isAutoRotateEnabled,
        activeMapLayers: { ...snap.activeMapLayers },
        hasEnteredArchive: true,
      });
    } else if (fallbackId) {
      useBrowsingStore.setState({ hasEnteredArchive: true });
    }
  }, []);

  // 并行加载公开档案馆旅程、地点与全局已发布手记索引（支持失败后手动重试）
  useEffect(() => {
    let active = true;
    if (archiveReloadSeq > 0) {
      setArchiveRetrying(true);
    }

    Promise.all([
      archiveRepository.listLocationMapCards(null),
      archiveRepository.listPublishedTripsWithStops(),
      archiveRepository.listAllPublishedJournals(),
      archiveRepository.listPublishedJournalQuotes().catch((err: unknown) => {
        console.warn('手记文字片段接口降级，封面仅保留馆藏诗句:', err);
        return [] as PublicJournalQuote[];
      }),
      archiveRepository.listPublicGalleryPhotos().catch((err: unknown) => {
        console.warn('动态画廊照片接口降级，回退至公开地点封面:', err);
        return null;
      }),
    ])
      .then(
        ([loadedLocations, loadedTrips, loadedJournals, loadedQuotes, loadedGallery]) => {
        if (!active) {
          return;
        }
        setAllLocations(loadedLocations);
        setTrips(loadedTrips);
        setAllJournals(loadedJournals);
        setJournalQuotes(loadedQuotes);

        // 若画廊专属接口异常则返回 null，安全回退为公开地点真实封面（严禁伪造坐标或占位图）
        const resolvedGallery: PublicGalleryPhoto[] =
          loadedGallery !== null
            ? loadedGallery
            : loadedLocations
                .filter(
                  (loc) =>
                    Boolean(loc.resolvedStorageUrl) &&
                    !loc.resolvedStorageUrl.endsWith('/fallback-cover.svg')
                )
                .map((loc) => ({
                  id: `loc-fallback:${loc.id}`,
                  mediaId: null,
                  storageUrl: loc.resolvedStorageUrl,
                  thumbUrl: loc.resolvedThumbUrl,
                  locationId: loc.id,
                  journalSlug: null,
                  tripId: loc.tripIds[0] ?? null,
                  isSpecial: loc.hasSpecialJournal,
                }));
        setGalleryPhotos(resolvedGallery);
        setArchiveNotice(null);
        setArchiveRetrying(false);
        setDataLoaded(true);
        // 严格遵守优先级红线：非首屏画廊照片交由统一调度器 P5 在封面就绪后温和预解码，绝不抢占首屏卫星带宽
        mapRef.current?.scheduleLowPriorityImages(
          resolvedGallery
            .slice(0, 6)
            .map((item) => item.storageUrl)
            .filter(Boolean)
        );
        }
      )
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        const rawMessage = error instanceof Error ? error.message : '';
        const message = rawMessage
          ? `公开档案馆数据加载失败（${rawMessage}），请检查网络后重试。`
          : '公开档案馆数据加载失败，请检查网络后重试。';
        console.error('加载公开档案馆数据失败:', error);
        setArchiveNotice(message);
        setArchiveRetrying(false);
        setDataLoaded(true);
      });

    return () => {
      active = false;
    };
  }, [archiveReloadSeq]);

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

  const introCoordHints = useMemo(() => {
    return allLocations.slice(0, 4).map((loc) => {
      const latLabel = `${Math.abs(loc.lat).toFixed(4)}° ${loc.lat >= 0 ? 'N' : 'S'}`;
      const lngLabel = `${Math.abs(loc.lng).toFixed(4)}° ${loc.lng >= 0 ? 'E' : 'W'}`;
      return `${latLabel} · ${lngLabel} · ${loc.name}`;
    });
  }, [allLocations]);

  // 无快照但存在直链三级回退地点时，待数据与地图就绪后聚焦并打开右侧地点档案窗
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

  const isCoverVisible = !hasEnteredArchive;
  const isDrawerVisible = Boolean(
    hasEnteredArchive && drawerOpen && selectedLocation
  );
  const isGalleryOpen = Boolean(
    hasEnteredArchive && !isDrawerVisible && galleryPhotos.length > 0
  );
  const isGalleryTempHidden = Boolean(isCompactDesktop && menuOpen);

  useEffect(() => {
    return () => {
      if (revealDrawerTimerRef.current !== null) {
        clearTimeout(revealDrawerTimerRef.current);
        revealDrawerTimerRef.current = null;
      }
    };
  }, []);

  // 实时把活动面板（左全高菜单、右画廊/地点窗、左下 HUD）矩形同步至通用挂卡避让引擎
  const syncObstacleRects = useCallback(() => {
    const rects: ScreenObstacleRect[] = [];
    const pad = 8;
    const pushIfActive = (el: HTMLElement | null, active: boolean) => {
      if (!el || !active) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rects.push({
          left: r.left - pad,
          top: r.top - pad,
          right: r.right + pad,
          bottom: r.bottom + pad,
        });
      }
    };
    pushIfActive(leftDrawerRef.current, menuOpen && !isCoverVisible);
    pushIfActive(
      galleryPanelRef.current,
      isGalleryOpen && !isGalleryTempHidden && (!isMobile || galleryCollapsed)
    );
    pushIfActive(rightDrawerRef.current, isDrawerVisible);
    pushIfActive(clusterPickerRef.current, Boolean(activeCluster && !isCoverVisible));
    pushIfActive(regionNavRef.current, Boolean(regionNav.canGoBack && !isCoverVisible));
    pushIfActive(bottomDockRef.current, !isCoverVisible);
    mapRef.current?.setObstacleRects(rects);
  }, [
    menuOpen,
    isCoverVisible,
    isGalleryOpen,
    galleryCollapsed,
    isGalleryTempHidden,
    isMobile,
    isDrawerVisible,
    activeCluster,
    regionNav.canGoBack,
  ]);

  useEffect(() => {
    syncObstacleRects();
    const timer = setTimeout(syncObstacleRects, 420);
    window.addEventListener('resize', syncObstacleRects, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        syncObstacleRects();
      });
      const observedEls = [
        leftDrawerRef.current,
        galleryPanelRef.current,
        rightDrawerRef.current,
        clusterPickerRef.current,
        regionNavRef.current,
        bottomDockRef.current,
      ];
      for (const el of observedEls) {
        if (el) {
          ro.observe(el);
        }
      }
    }

    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', syncObstacleRects);
      ro?.disconnect();
    };
  }, [syncObstacleRects, drawerExpanded]);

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
    setTileNotice(
      `部分在线卫星底图暂未加载${sourceSuffix}，地球交互仍可正常使用。`
    );
  }, []);

  const handlePreloadProgress = useCallback((info: MapPreloadProgress) => {
    setPreloadState(info);
  }, []);

  const handleIntroFadingStart = useCallback(() => {
    setIntroActive(false);
  }, []);

  const handleIntroFinished = useCallback(() => {
    setIntroActive(false);
    mapRef.current?.setIntroActive(false);
    setIntroOverlayPending(false);
  }, []);

  const handleInteractionStateChange = useCallback(
    (nextState: MapInteractionState) => {
      setReducedMotion(nextState.reducedMotion);
      setTerrainAvailable(nextState.terrainAvailable);
      setCloudsAvailable(nextState.cloudsAvailable);
      setCurrentZoom(nextState.zoom);
      syncFromMapState(nextState);
    },
    [syncFromMapState]
  );

  const handleEnterArchive = useCallback(
    (targetTripId: string | null = null) => {
      setHasEnteredArchive(true);
      if (targetTripId) {
        setSelectedTripId(targetTripId);
        mapRef.current?.setCoverMode(false);
        const targetTrip =
          trips.find((trip) => trip.id === targetTripId) ?? null;
        if (targetTrip) {
          mapRef.current?.flyToTrip(targetTrip);
        }
      } else {
        mapRef.current?.enterArchiveFromCover(null);
      }
    },
    [setHasEnteredArchive, setSelectedTripId, trips]
  );

  const handleCoverGlobeClick = useCallback(
    (lnglat: [number, number]) => {
      setHasEnteredArchive(true);
      mapRef.current?.enterArchiveFromCover(lnglat);
    },
    [setHasEnteredArchive]
  );

  const activeClusterLocations = useMemo(() => {
    if (!activeCluster) {
      return [] as LocationMapCard[];
    }
    const memberSet = new Set(activeCluster.memberLocationIds);
    return visibleLocations
      .filter((loc) => memberSet.has(loc.id))
      .sort((a, b) => {
        if (a.hasSpecialJournal !== b.hasSpecialJournal) {
          return a.hasSpecialJournal ? -1 : 1;
        }
        if (a.publishedJournalCount !== b.publishedJournalCount) {
          return b.publishedJournalCount - a.publishedJournalCount;
        }
        return a.name.localeCompare(b.name, 'zh-Hans-CN') || a.id.localeCompare(b.id);
      });
  }, [activeCluster, visibleLocations]);

  useEffect(() => {
    if (!activeCluster) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActiveCluster(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCluster]);

  useEffect(() => {
    if (
      !regionNav.canGoBack ||
      isCoverVisible ||
      isDrawerVisible ||
      activeCluster ||
      menuOpen
    ) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        mapRef.current?.stepBackRegion();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [regionNav.canGoBack, isCoverVisible, isDrawerVisible, activeCluster, menuOpen]);

  const handleReturnToCover = useCallback(() => {
    setMenuOpen(false);
    setActiveCluster(null);
    closeDrawer();
    mapRef.current?.returnToCoverView();
    setHasEnteredArchive(false);
  }, [closeDrawer, setHasEnteredArchive]);

  /** 左上角面包屑「世界」与左下角「地球」统一入口：切回 WORLD 并在当前经纬度中心平滑拉远至 Z 2.55 */
  const handleReturnToWorld = useCallback(() => {
    setActiveCluster(null);
    mapRef.current?.resetGlobeView();
  }, []);

  const handleMapLocationSelect = useCallback(
    (location: LocationMapCard | null) => {
      setActiveCluster(null);
      if (location) {
        setHasEnteredArchive(true);
        storeSelectLocation(location.id, true);
        if (isCompactDesktop) {
          setMenuOpen(false);
        }
      } else {
        closeDrawer();
      }
    },
    [setHasEnteredArchive, storeSelectLocation, closeDrawer, isCompactDesktop]
  );

  const handleMapClusterSelect = useCallback(
    (cluster: ClusterMarkerItem) => {
      setHasEnteredArchive(true);
      closeDrawer();
      mapRef.current?.selectLocation(null);
      setActiveCluster(cluster);
      if (isCompactDesktop) {
        setMenuOpen(false);
      }
    },
    [setHasEnteredArchive, closeDrawer, isCompactDesktop]
  );

  const handleSelectClusterMember = useCallback(
    (location: LocationMapCard) => {
      setActiveCluster(null);
      setHasEnteredArchive(true);
      storeSelectLocation(location.id, true);
      if (isCompactDesktop) {
        setMenuOpen(false);
      }
      if (status !== 'webgl-unavailable' && status !== 'error') {
        mapRef.current?.focusLocationById(location.id);
      }
    },
    [setHasEnteredArchive, storeSelectLocation, isCompactDesktop, status]
  );

  const handleCloseDrawer = useCallback(() => {
    if (revealDrawerTimerRef.current !== null) {
      clearTimeout(revealDrawerTimerRef.current);
      revealDrawerTimerRef.current = null;
    }
    closeDrawer();
    mapRef.current?.selectLocation(null);
  }, [closeDrawer]);

  /** 专职「← 返回旅图画廊」：关闭介绍栏、取消在途延迟并显式展开旅图橱窗 */
  const handleBackToGallery = useCallback(() => {
    if (revealDrawerTimerRef.current !== null) {
      clearTimeout(revealDrawerTimerRef.current);
      revealDrawerTimerRef.current = null;
    }
    closeDrawer();
    mapRef.current?.selectLocation(null);
    setGalleryCollapsed(false);
  }, [closeDrawer]);

  /** 动态画廊点击照片：立即驱动地球飞抵真实坐标并施加揭晓光环，随后平滑切换至地点档案 */
  const handleRevealPhotoFromGallery = useCallback(
    (photo: PublicGalleryPhoto) => {
      if (!photo.locationId) {
        return;
      }
      const targetLocationId = photo.locationId;
      if (revealDrawerTimerRef.current !== null) {
        clearTimeout(revealDrawerTimerRef.current);
        revealDrawerTimerRef.current = null;
      }
      setActiveCluster(null);
      setHasEnteredArchive(true);
      if (isCompactDesktop) {
        setMenuOpen(false);
      }
      if (status !== 'webgl-unavailable' && status !== 'error') {
        mapRef.current?.focusLocationById(targetLocationId, {
          revealPulse: true,
        });
      }
      // 保留 220ms 空间飞行先导感，随后右侧面板从暗夜画廊丝滑交叉淡入浅象牙地点档案
      revealDrawerTimerRef.current = setTimeout(() => {
        revealDrawerTimerRef.current = null;
        storeSelectLocation(targetLocationId, true);
      }, reducedMotion ? 0 : 220);
    },
    [setHasEnteredArchive, isCompactDesktop, status, storeSelectLocation, reducedMotion]
  );

  const handleToggleDrawerExpand = useCallback(() => {
    const next = !drawerExpanded;
    setDrawerExpanded(next);
    if (next && isCompactDesktop) {
      setMenuOpen(false);
    }
  }, [drawerExpanded, setDrawerExpanded, isCompactDesktop]);

  const handleToggleMenuOpen = useCallback(() => {
    setMenuOpen((prev) => {
      const next = !prev;
      if (next && isCompactDesktop && drawerExpanded) {
        setDrawerExpanded(false);
      }
      return next;
    });
  }, [isCompactDesktop, drawerExpanded, setDrawerExpanded]);

  const handleSelectTrip = useCallback(
    (tripId: string | null) => {
      setActiveCluster(null);
      setSelectedTripId(tripId);
      if (isMobile) {
        setMenuOpen(false);
      }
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
    [setSelectedTripId, isMobile, selectedLocationId, allLocations, closeDrawer, trips]
  );

  const handleMenuSelectLocation = useCallback(
    (location: LocationMapCard) => {
      setActiveCluster(null);
      setHasEnteredArchive(true);
      storeSelectLocation(location.id, true);
      if (isCompactDesktop) {
        setMenuOpen(false);
      }
      if (status !== 'webgl-unavailable' && status !== 'error') {
        mapRef.current?.focusLocationById(location.id);
      }
    },
    [setHasEnteredArchive, storeSelectLocation, isCompactDesktop, status]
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

  const handleToggleClouds = useCallback(() => {
    mapRef.current?.setCloudsVisible(activeMapLayers.showClouds === false);
  }, [activeMapLayers.showClouds]);

  const handleToggleTerrain = useCallback(() => {
    mapRef.current?.setTerrainVisible(!activeMapLayers.showTerrain);
  }, [activeMapLayers.showTerrain]);

  const handleOpenJournal = useCallback(
    (
      journal: PublicJournalSummary,
      sourceRect?: JournalExpandSourceRect
    ) => {
      setHasEnteredArchive(true);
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
          drawerExpanded,
          searchQuery,
        });
      }

      if (sourceRect && !reducedMotion) {
        const started = startJournalExpand({
          slug: journal.slug,
          title: journal.title,
          subtitle: journal.subtitle,
          sourceRect,
        });
        if (started) {
          return;
        }
      }
      navigate(`/journals/${journal.slug}`);
    },
    [
      setHasEnteredArchive,
      saveSnapshot,
      isGlobe,
      selectedTripId,
      selectedLocationId,
      isAutoRotateEnabled,
      activeMapLayers,
      drawerOpen,
      drawerExpanded,
      searchQuery,
      reducedMotion,
      startJournalExpand,
      navigate,
    ]
  );

  const projectScreenToLngLat = useCallback(
    (x: number, y: number) => mapRef.current?.projectScreenToLngLat(x, y) ?? null,
    []
  );

  const isFallbackMode = status === 'webgl-unavailable' || status === 'error';

  if (isFallbackMode) {
    return (
      <ArchivalDirectory
        trips={trips}
        locations={allLocations}
        journals={allJournals}
        selectedTripId={selectedTripId}
        selectedLocation={selectedLocation}
        drawerOpen={Boolean(drawerOpen && selectedLocation)}
        isMobile={isMobile}
        reasonMessage={
          status === 'error' && fatalError
            ? `地图引擎未能正常运行（${fatalError}）。已自动切换为静态档案目录，您仍可完整浏览全部地点档案与手记。`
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

  const hudVisibilityClass = `${styles.hudLayer} ${
    isCoverVisible ? styles.hudHidden : ''
  }`;

  return (
    <main
      className={`${styles.page} ${
        isCoverVisible ? styles.coverMapMask : styles.archiveMapActive
      }`}
    >
      <MapCanvas
        ref={mapRef}
        locations={visibleLocations}
        trips={trips}
        selectedTripId={selectedTripId}
        initialSnapshot={initialSnapshot}
        initialCoverMode={isCoverVisible}
        initialIntroActive={shouldStartWithIntro}
        isMobile={isMobile}
        onStatusChange={handleStatusChange}
        onTileError={handleTileError}
        onInteractionStateChange={handleInteractionStateChange}
        onPreloadProgress={handlePreloadProgress}
        onLocationSelect={handleMapLocationSelect}
        onClusterSelect={handleMapClusterSelect}
        onRegionStateChange={setRegionNav}
        onCoverGlobeClick={handleCoverGlobeClick}
        onRequestReturnToCover={handleReturnToCover}
      />

      <IntroPreloader
        enabled={shouldStartWithIntro}
        preloadProgress={preloadState.progress}
        preloadStage={preloadState.stage}
        preloadReady={preloadState.ready}
        preloadTerminalReason={preloadState.terminalReason}
        dataReady={dataLoaded}
        isMobile={isMobile}
        coordHints={introCoordHints}
        onFadingStart={handleIntroFadingStart}
        onFinished={handleIntroFinished}
      />

      <GlobeCoverOverlay
        visible={isCoverVisible}
        introActive={introActive}
        isMobile={isMobile}
        trips={trips}
        locationCount={allLocations.length}
        journalCount={allJournals.length}
        journalQuotes={journalQuotes}
        introPending={introOverlayPending}
        projectScreenToLngLat={projectScreenToLngLat}
        onEnterArchive={handleEnterArchive}
      />

      {/* 左上角：YBCA 悬浮液态玻璃菜单按钮 + 品牌胶囊（彻底离开右下角禁区） */}
      <div
        className={`${styles.topLeftCluster} ${hudVisibilityClass} ${
          menuOpen && !isCoverVisible ? styles.topLeftHidden : ''
        }`}
      >
        <GlassMenuButton
          open={menuOpen && !isCoverVisible}
          ariaControls={menuPanelId}
          onClick={handleToggleMenuOpen}
        />

        <button
          type="button"
          className={styles.brandPill}
          title="返回地球封面"
          aria-label="旅行手账档案馆，点击返回地球封面"
          onClick={handleReturnToCover}
        >
          <BrandMark size={20} />
          <span className={styles.brandTitle}>旅行手账档案馆</span>
          <span className={styles.brandDivider} aria-hidden="true" />
          <span className={styles.brandSub}>返回封面</span>
        </button>
      </div>

      {/* 行政区域逐级探索面包屑 + 返回上一级导航条 */}
      {regionNav.canGoBack && !isCoverVisible ? (
        <nav
          ref={regionNavRef}
          className={`${styles.regionNavBar} ${hudVisibilityClass} ${
            menuOpen ? styles.regionNavShifted : ''
          }`}
          aria-label="行政区域探索路径"
        >
          <button
            type="button"
            className={styles.regionBackBtn}
            onClick={() => mapRef.current?.stepBackRegion()}
            title={
              regionNav.backLabel
                ? `返回上一级（当前：${regionNav.backLabel}）`
                : '返回上一级行政区域'
            }
            aria-label={
              regionNav.mode === 'PROVINCE_DETAIL'
                ? '返回中国总览'
                : '返回世界视角'
            }
          >
            {regionNav.mode === 'PROVINCE_DETAIL'
              ? '← 返回中国'
              : '← 返回世界'}
          </button>
          <span className={styles.regionNavDivider} aria-hidden="true" />
          <ol className={styles.regionCrumbs}>
            <li>
              <button
                type="button"
                className={styles.regionCrumbBtn}
                onClick={handleReturnToWorld}
              >
                世界
              </button>
            </li>
            {regionNav.breadcrumb.map((crumb, idx) => {
              const isLast = idx === regionNav.breadcrumb.length - 1;
              return (
                <li key={crumb.id} className={styles.regionCrumbItem}>
                  <span className={styles.regionCrumbSep} aria-hidden="true">
                    ›
                  </span>
                  <button
                    type="button"
                    className={`${styles.regionCrumbBtn} ${
                      isLast ? styles.regionCrumbActive : ''
                    }`}
                    aria-current={isLast ? 'location' : undefined}
                    onClick={() => {
                      if (!isLast) {
                        mapRef.current?.navigateToRegion(crumb.id);
                      }
                    }}
                  >
                    {crumb.label}
                    {isLast ? ` (${crumb.locationCount} 处)` : ''}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}

      {archiveNotice ? (
        <div className={styles.tileNotice} role="alert">
          <span>{archiveNotice}</span>
          <button
            type="button"
            className={styles.tileNoticeRetry}
            disabled={archiveRetrying}
            onClick={() => setArchiveReloadSeq((seq) => seq + 1)}
            aria-label="重新加载公开档案馆数据"
          >
            {archiveRetrying ? '重试中…' : '重新加载'}
          </button>
          <button
            type="button"
            className={styles.tileNoticeClose}
            onClick={() => setArchiveNotice(null)}
            aria-label="关闭档案加载提示"
          >
            知道了
          </button>
        </div>
      ) : tileNotice && !isCoverVisible ? (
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

      {/* 左下角：馆藏统计 + 紧凑缩放与当前中心全球复位条（绝不触碰右下角 Netlify 标识） */}
      <div
        ref={bottomDockRef}
        className={[
          styles.bottomLeftDock,
          hudVisibilityClass,
          menuOpen && !isCoverVisible ? styles.dockShiftedByMenu : '',
          isMobile && isDrawerVisible ? styles.dockHiddenForMobileSheet : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <div className={styles.statChip} aria-live="polite">
          {archiveNotice && allLocations.length === 0 ? (
            <span>公开档案暂未加载（请点击上方重试）</span>
          ) : (
            <>
              已收录 <strong>{allLocations.length}</strong> 处地点 ·{' '}
              <strong>{allJournals.length}</strong> 篇手记
            </>
          )}
        </div>

        <div className={styles.controls} aria-label="地图视角控制">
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
          <div
            className={styles.zoomReadout}
            role="status"
            aria-label={`当前地图缩放倍率 ${currentZoom.toFixed(2)}`}
            title="当前地图缩放倍率（数值越大越近）"
            data-testid="map-zoom-readout"
          >
            <span>Z</span>
            <strong>{currentZoom.toFixed(2)}</strong>
          </div>
          <div className={styles.divider} aria-hidden="true" />
          <button
            type="button"
            className={`${styles.controlBtn} ${styles.controlBtnText}`}
            title="以当前位置拉远至全球视角 (Z2.55)"
            aria-label="回到默认全球视角"
            onClick={handleReturnToWorld}
          >
            地球
          </button>
        </div>
      </div>

      {/* 左侧全高度（100dvh）深空烟灰 Liquid Glass 导航菜单 */}
      <MainMenu
        open={menuOpen && !isCoverVisible}
        isMobile={isMobile}
        drawerRef={leftDrawerRef}
        panelId={menuPanelId}
        trips={trips}
        locations={visibleLocations}
        allLocations={allLocations}
        journals={allJournals}
        selectedTripId={selectedTripId}
        searchQuery={searchQuery}
        isGlobe={isGlobe}
        isAutoRotateEnabled={isAutoRotateEnabled}
        reducedMotion={reducedMotion}
        layers={activeMapLayers}
        terrainAvailable={terrainAvailable}
        cloudsAvailable={cloudsAvailable}
        currentZoom={currentZoom}
        onSearchQueryChange={setSearchQuery}
        onClose={() => setMenuOpen(false)}
        onSelectTrip={handleSelectTrip}
        onToggleGlobe={handleToggleGlobe}
        onToggleAutoRotate={handleToggleAutoRotate}
        onTogglePhotos={handleTogglePhotos}
        onToggleHybrid={handleToggleHybrid}
        onToggleRoute={handleToggleRoute}
        onToggleClouds={handleToggleClouds}
        onToggleTerrain={handleToggleTerrain}
        onResetGlobeView={() => mapRef.current?.resetGlobeView()}
        onSelectLocation={handleMenuSelectLocation}
        onOpenJournal={handleOpenJournal}
        onReturnToCover={handleReturnToCover}
      />

      {/* 右侧动态旅行画廊（默认态严守未知感，点击任意实拍写真飞往真实坐标并揭晓地点） */}
      <TravelGalleryPanel
        open={isGalleryOpen}
        isMobile={isMobile}
        collapsed={galleryCollapsed}
        tempHidden={isGalleryTempHidden}
        mobileBelowBreadcrumb={regionNav.canGoBack}
        photos={galleryPhotos}
        panelRef={galleryPanelRef}
        scrollMemoryRef={galleryScrollMemoryRef}
        onToggleCollapse={() => setGalleryCollapsed((prev) => !prev)}
        onRevealPhoto={handleRevealPhotoFromGallery}
      />

      {/* 同坐标或最大缩放下仍不可分的聚合地点选择浮层 */}
      {activeCluster && !isCoverVisible && activeClusterLocations.length > 0 ? (
        <aside
          ref={clusterPickerRef}
          className={styles.clusterPicker}
          role="dialog"
          aria-label={`${activeCluster.label} 聚合地点列表`}
        >
          <div className={styles.clusterPickerHeader}>
            <div className={styles.clusterPickerTitleWrap}>
              <span className={styles.clusterPickerBadge}>
                {activeClusterLocations.length} 处相近地点
              </span>
              <h2 className={styles.clusterPickerTitle}>{activeCluster.label}</h2>
              <p className={styles.clusterPickerSub}>
                坐标重合或已达最大缩放，请选择要查看的地点档案
              </p>
            </div>
            <button
              type="button"
              className={styles.clusterPickerClose}
              onClick={() => setActiveCluster(null)}
              aria-label="关闭聚合地点列表"
            >
              ×
            </button>
          </div>
          <ul className={styles.clusterPickerList}>
            {activeClusterLocations.map((loc) => (
              <li key={loc.id}>
                <button
                  type="button"
                  className={styles.clusterPickerItem}
                  onClick={() => handleSelectClusterMember(loc)}
                >
                  <span className={styles.clusterPickerThumbWrap}>
                    {loc.resolvedThumbUrl ? (
                      <img
                        src={loc.resolvedThumbUrl}
                        alt=""
                        className={styles.clusterPickerThumb}
                        loading="lazy"
                      />
                    ) : (
                      <span className={styles.clusterPickerThumbFallback} aria-hidden="true" />
                    )}
                  </span>
                  <span className={styles.clusterPickerMeta}>
                    <span className={styles.clusterPickerNameRow}>
                      <span className={styles.clusterPickerName}>{loc.name}</span>
                      {loc.hasSpecialJournal ? (
                        <span className={styles.clusterPickerSpecial}>精选</span>
                      ) : null}
                    </span>
                    <span className={styles.clusterPickerSubRow}>
                      <span className={styles.clusterPickerRegion}>
                        {Array.from(
                          new Set(
                            [loc.province, loc.city, loc.region, loc.country]
                              .map((s) => (s ?? '').trim())
                              .filter(Boolean)
                          )
                        ).join(' · ') || '旅途坐标'}
                      </span>
                      <span className={styles.clusterPickerCount}>
                        {loc.publishedJournalCount} 篇手记
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      ) : null}

      {/* 右侧浅象牙画廊地点档案窗（支持自由调宽 / 双击约 80% 伪全屏 / 直接展示完整手记图文） */}
      <LocationDrawer
        open={isDrawerVisible}
        location={selectedLocation}
        isMobile={isMobile}
        expanded={drawerExpanded}
        onToggleExpand={handleToggleDrawerExpand}
        shellRef={rightDrawerRef}
        showBackToGallery={galleryPhotos.length > 0}
        onBackToGallery={handleBackToGallery}
        onOpenJournal={handleOpenJournal}
        onClose={handleCloseDrawer}
      />

      {/* 封面阶段完全不渲染用户栏，也不占用或预留右上角空间；进入档案地图后才显示。 */}
      {!isCoverVisible ? <PublicAccountDock variant="map" /> : null}
    </main>
  );
}
