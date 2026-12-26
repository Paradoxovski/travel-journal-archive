import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { LocationMapCard, TripWithStops } from '../../types/domain';
import type {
  MapCameraTelemetry,
  MapCanvasHandle,
  MapInteractionState,
  MapLifecycleStatus,
  MapPreloadProgress,
  MapRegionNavigationState,
  MapTileErrorInfo,
} from '../../types/map';
import type { MapBrowsingSnapshot } from '../../types/snapshot';
import type { ClusterMarkerItem } from './clusterEngine';
import { CosmicStarfield } from './CosmicStarfield';
import { MapController } from './mapController';
import { COVER_GLOBE_VIEW } from './styleConfig';
import { checkWebGLSupport } from './webglCheck';
import styles from './MapCanvas.module.css';

interface MapCanvasProps {
  locations?: readonly LocationMapCard[];
  trips?: readonly TripWithStops[];
  selectedTripId?: string | null;
  initialSnapshot?: MapBrowsingSnapshot | null;
  initialCoverMode?: boolean;
  initialIntroActive?: boolean;
  isMobile?: boolean;
  onStatusChange?: (status: MapLifecycleStatus, message?: string) => void;
  onTileError?: (info: MapTileErrorInfo) => void;
  onInteractionStateChange?: (state: MapInteractionState) => void;
  onPreloadProgress?: (info: MapPreloadProgress) => void;
  onLocationSelect?: (location: LocationMapCard | null) => void;
  onClusterSelect?: (cluster: ClusterMarkerItem) => void;
  onRegionStateChange?: (state: MapRegionNavigationState) => void;
  onCoverGlobeClick?: (lnglat: [number, number]) => void;
  onRequestReturnToCover?: () => void;
}

const EMPTY_LOCATIONS: readonly LocationMapCard[] = [];
const EMPTY_TRIPS: readonly TripWithStops[] = [];

/**
 * 极薄 React 地图舞台包装组件
 * - 底层挂载单 Canvas 2D 多层动态星空 CosmicStarfield（零额外 WebGL 上下文）
 * - 上层单次初始化 MapLibre 3D 地球 MapController 与命令式数据/快照/避让同步
 */
export const MapCanvas = forwardRef<MapCanvasHandle, MapCanvasProps>(
  function MapCanvas(
    {
      locations = EMPTY_LOCATIONS,
      trips = EMPTY_TRIPS,
      selectedTripId = null,
      initialSnapshot = null,
      initialCoverMode = false,
      initialIntroActive = false,
      isMobile = false,
      onStatusChange,
      onTileError,
      onInteractionStateChange,
      onPreloadProgress,
      onLocationSelect,
      onClusterSelect,
      onRegionStateChange,
      onCoverGlobeClick,
      onRequestReturnToCover,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const controllerRef = useRef<MapController | null>(null);
    const statusCallbackRef = useRef(onStatusChange);
    const tileErrorCallbackRef = useRef(onTileError);
    const interactionCallbackRef = useRef(onInteractionStateChange);
    const preloadCallbackRef = useRef(onPreloadProgress);
    const locationSelectCallbackRef = useRef(onLocationSelect);
    const clusterSelectCallbackRef = useRef(onClusterSelect);
    const regionStateCallbackRef = useRef(onRegionStateChange);
    const coverClickCallbackRef = useRef(onCoverGlobeClick);
    const returnCoverCallbackRef = useRef(onRequestReturnToCover);
    const initialSnapshotRef = useRef<MapBrowsingSnapshot | null>(initialSnapshot);
    const initialCoverModeRef = useRef<boolean>(initialCoverMode);
    const initialIntroActiveRef = useRef<boolean>(initialIntroActive);
    const latestDataRef = useRef({ locations, trips, selectedTripId });

    // 高频相机遥测 ref，直通 CosmicStarfield 实现 0 React 重渲染的多层星空视差
    const cameraTelemetryRef = useRef<MapCameraTelemetry>({
      lng: initialSnapshot?.center[0] ?? COVER_GLOBE_VIEW.center[0],
      lat: initialSnapshot?.center[1] ?? COVER_GLOBE_VIEW.center[1],
      zoom: initialSnapshot?.zoom ?? COVER_GLOBE_VIEW.zoom,
      pitch: initialSnapshot?.pitch ?? COVER_GLOBE_VIEW.pitch,
      bearing: initialSnapshot?.bearing ?? COVER_GLOBE_VIEW.bearing,
    });

    statusCallbackRef.current = onStatusChange;
    tileErrorCallbackRef.current = onTileError;
    interactionCallbackRef.current = onInteractionStateChange;
    preloadCallbackRef.current = onPreloadProgress;
    locationSelectCallbackRef.current = onLocationSelect;
    clusterSelectCallbackRef.current = onClusterSelect;
    regionStateCallbackRef.current = onRegionStateChange;
    coverClickCallbackRef.current = onCoverGlobeClick;
    returnCoverCallbackRef.current = onRequestReturnToCover;
    latestDataRef.current = { locations, trips, selectedTripId };

    useImperativeHandle(
      ref,
      () => ({
        zoomIn() {
          controllerRef.current?.zoomIn();
        },
        zoomOut() {
          controllerRef.current?.zoomOut();
        },
        resetGlobeView() {
          controllerRef.current?.resetGlobeView();
        },
        setProjection(projection) {
          controllerRef.current?.setProjection(projection);
        },
        setAutoRotate(enabled) {
          controllerRef.current?.setAutoRotate(enabled);
        },
        setPhotosVisible(visible) {
          controllerRef.current?.setPhotosVisible(visible);
        },
        setHybridLayerVisible(visible) {
          controllerRef.current?.setHybridLayerVisible(visible);
        },
        setRouteVisible(visible) {
          controllerRef.current?.setRouteVisible(visible);
        },
        setCloudsVisible(visible) {
          controllerRef.current?.setCloudsVisible(visible);
        },
        setTerrainVisible(visible) {
          controllerRef.current?.setTerrainVisible(visible);
        },
        setCoverMode(isCover) {
          controllerRef.current?.setCoverMode(isCover);
        },
        setIntroActive(active) {
          controllerRef.current?.setIntroActive(active);
        },
        enterArchiveFromCover(targetLngLat) {
          controllerRef.current?.enterArchiveFromCover(targetLngLat);
        },
        returnToCoverView() {
          controllerRef.current?.returnToCoverView();
        },
        selectLocation(locationId) {
          controllerRef.current?.selectLocation(locationId);
        },
        focusLocationById(locationId, options) {
          return controllerRef.current?.focusLocationById(locationId, options) ?? false;
        },
        navigateToRegion(regionId) {
          controllerRef.current?.navigateToRegion(regionId);
        },
        returnToWorldPreservingCamera() {
          controllerRef.current?.returnToWorldPreservingCamera();
        },
        stepBackRegion() {
          controllerRef.current?.stepBackRegion();
        },
        getGeoConflicts() {
          return controllerRef.current?.getGeoConflicts() ?? [];
        },
        flyToTrip(trip) {
          controllerRef.current?.flyToTrip(trip);
        },
        setObstacleRects(rects) {
          controllerRef.current?.setObstacleRects(rects);
        },
        projectScreenToLngLat(x, y) {
          return controllerRef.current?.projectScreenToLngLat(x, y) ?? null;
        },
        captureCameraView() {
          return controllerRef.current?.captureCameraView() ?? null;
        },
        restoreSnapshot(snapshot) {
          return controllerRef.current?.restoreSnapshot(snapshot) ?? false;
        },
        prewarmAt(lng, lat) {
          controllerRef.current?.prewarmAt(lng, lat);
        },
        cancelPrewarm() {
          controllerRef.current?.cancelPrewarm();
        },
        scheduleLowPriorityImages(urls) {
          controllerRef.current?.scheduleLowPriorityImages(urls);
        },
      }),
      []
    );

    useEffect(() => {
      const container = containerRef.current;
      if (!container) {
        return;
      }

      if (!checkWebGLSupport()) {
        statusCallbackRef.current?.('webgl-unavailable');
        return;
      }

      let controller: MapController | null = null;
      try {
        controller = new MapController(container, {
          initialSnapshot: initialSnapshotRef.current,
          initialCoverMode: initialCoverModeRef.current,
          initialIntroActive: initialIntroActiveRef.current,
          onStatusChange: (status, message) => {
            statusCallbackRef.current?.(status, message);
          },
          onTileError: (info) => {
            tileErrorCallbackRef.current?.(info);
          },
          onInteractionStateChange: (state) => {
            interactionCallbackRef.current?.(state);
          },
          onPreloadProgress: (info) => {
            preloadCallbackRef.current?.(info);
          },
          onLocationSelect: (location) => {
            locationSelectCallbackRef.current?.(location);
          },
          onClusterSelect: (cluster) => {
            clusterSelectCallbackRef.current?.(cluster);
          },
          onRegionStateChange: (state) => {
            regionStateCallbackRef.current?.(state);
          },
          onCameraTelemetry: (telemetry) => {
            cameraTelemetryRef.current = telemetry;
          },
          onCoverGlobeClick: (lnglat) => {
            coverClickCallbackRef.current?.(lnglat);
          },
          onRequestReturnToCover: () => {
            returnCoverCallbackRef.current?.();
          },
        });
        controllerRef.current = controller;
        const initial = latestDataRef.current;
        controller.syncData(initial.locations, initial.trips, initial.selectedTripId);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : '无法初始化 WebGL 地图引擎';
        statusCallbackRef.current?.('error', message);
      }

      return () => {
        if (controller) {
          controller.destroy();
        }
        controllerRef.current = null;
      };
    }, []);

    useEffect(() => {
      controllerRef.current?.syncData(locations, trips, selectedTripId);
    }, [locations, trips, selectedTripId]);

    return (
      <div className={styles.stage}>
        <CosmicStarfield cameraRef={cameraTelemetryRef} isMobile={isMobile} />
        <div
          ref={containerRef}
          className={styles.mapContainer}
          aria-label="3D 卫星地球地图"
        />
      </div>
    );
  }
);
