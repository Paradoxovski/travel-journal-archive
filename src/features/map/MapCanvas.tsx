import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { LocationMapCard, TripWithStops } from '../../types/domain';
import type {
  MapCanvasHandle,
  MapInteractionState,
  MapLifecycleStatus,
  MapTileErrorInfo,
} from '../../types/map';
import type { MapBrowsingSnapshot } from '../../types/snapshot';
import { MapController } from './mapController';
import { checkWebGLSupport } from './webglCheck';
import styles from './MapCanvas.module.css';

interface MapCanvasProps {
  locations?: readonly LocationMapCard[];
  trips?: readonly TripWithStops[];
  selectedTripId?: string | null;
  initialSnapshot?: MapBrowsingSnapshot | null;
  onStatusChange?: (status: MapLifecycleStatus, message?: string) => void;
  onTileError?: (info: MapTileErrorInfo) => void;
  onInteractionStateChange?: (state: MapInteractionState) => void;
  onLocationSelect?: (location: LocationMapCard | null) => void;
}

const EMPTY_LOCATIONS: readonly LocationMapCard[] = [];
const EMPTY_TRIPS: readonly TripWithStops[] = [];

/**
 * 极薄 React 地图容器包装组件
 * 仅负责挂载稳定 DOM 容器、单次初始化 MapController 与命令式数据/快照同步
 */
export const MapCanvas = forwardRef<MapCanvasHandle, MapCanvasProps>(
  function MapCanvas(
    {
      locations = EMPTY_LOCATIONS,
      trips = EMPTY_TRIPS,
      selectedTripId = null,
      initialSnapshot = null,
      onStatusChange,
      onTileError,
      onInteractionStateChange,
      onLocationSelect,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const controllerRef = useRef<MapController | null>(null);
    const statusCallbackRef = useRef(onStatusChange);
    const tileErrorCallbackRef = useRef(onTileError);
    const interactionCallbackRef = useRef(onInteractionStateChange);
    const locationSelectCallbackRef = useRef(onLocationSelect);
    const initialSnapshotRef = useRef<MapBrowsingSnapshot | null>(initialSnapshot);
    const latestDataRef = useRef({ locations, trips, selectedTripId });

    // 同步最新回调引用与数据引用，避免父组件重渲染触发 MapController 重建
    statusCallbackRef.current = onStatusChange;
    tileErrorCallbackRef.current = onTileError;
    interactionCallbackRef.current = onInteractionStateChange;
    locationSelectCallbackRef.current = onLocationSelect;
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
        selectLocation(locationId) {
          controllerRef.current?.selectLocation(locationId);
        },
        focusLocationById(locationId) {
          return controllerRef.current?.focusLocationById(locationId) ?? false;
        },
        flyToTrip(trip) {
          controllerRef.current?.flyToTrip(trip);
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
          onStatusChange: (status, message) => {
            statusCallbackRef.current?.(status, message);
          },
          onTileError: (info) => {
            tileErrorCallbackRef.current?.(info);
          },
          onInteractionStateChange: (state) => {
            interactionCallbackRef.current?.(state);
          },
          onLocationSelect: (location) => {
            locationSelectCallbackRef.current?.(location);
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

    // 数据变更时原地更新 Marker 与旅程轨迹数据源，绝不重建 Map 实例
    useEffect(() => {
      controllerRef.current?.syncData(locations, trips, selectedTripId);
    }, [locations, trips, selectedTripId]);

    return (
      <div className={styles.stage}>
        <div
          ref={containerRef}
          className={styles.mapContainer}
          aria-label="3D 卫星地球地图"
        />
      </div>
    );
  }
);
