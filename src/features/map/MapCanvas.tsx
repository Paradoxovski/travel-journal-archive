import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type {
  MapCanvasHandle,
  MapInteractionState,
  MapLifecycleStatus,
  MapTileErrorInfo,
} from '../../types/map';
import { MapController } from './mapController';
import { checkWebGLSupport } from './webglCheck';
import styles from './MapCanvas.module.css';

interface MapCanvasProps {
  onStatusChange?: (status: MapLifecycleStatus, message?: string) => void;
  onTileError?: (info: MapTileErrorInfo) => void;
  onInteractionStateChange?: (state: MapInteractionState) => void;
}

/**
 * 极薄 React 地图容器包装组件
 * 仅负责挂载稳定 DOM 容器、单次初始化 MapController 与卸载销毁
 */
export const MapCanvas = forwardRef<MapCanvasHandle, MapCanvasProps>(
  function MapCanvas(
    { onStatusChange, onTileError, onInteractionStateChange },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const controllerRef = useRef<MapController | null>(null);
    const statusCallbackRef = useRef(onStatusChange);
    const tileErrorCallbackRef = useRef(onTileError);
    const interactionCallbackRef = useRef(onInteractionStateChange);

    // 同步最新回调引用，避免父组件重渲染触发 MapController 重建
    statusCallbackRef.current = onStatusChange;
    tileErrorCallbackRef.current = onTileError;
    interactionCallbackRef.current = onInteractionStateChange;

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
        setHybridLayerVisible(visible) {
          controllerRef.current?.setHybridLayerVisible(visible);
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
          onStatusChange: (status, message) => {
            statusCallbackRef.current?.(status, message);
          },
          onTileError: (info) => {
            tileErrorCallbackRef.current?.(info);
          },
          onInteractionStateChange: (state) => {
            interactionCallbackRef.current?.(state);
          },
        });
        controllerRef.current = controller;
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
