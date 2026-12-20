import { useCallback, useRef, useState } from 'react';
import { ErrorNotice } from '../components/ErrorNotice';
import { MapCanvas } from '../features/map/MapCanvas';
import type {
  MapCanvasHandle,
  MapInteractionState,
  MapLifecycleStatus,
  MapTileErrorInfo,
} from '../types/map';
import styles from './MapPage.module.css';

const INITIAL_INTERACTION_STATE: MapInteractionState = {
  projection: 'globe',
  isAutoRotateEnabled: false,
  reducedMotion: false,
  layers: {
    showHybrid: true,
  },
};

/**
 * 公开主入口页面（Task 0.2 阶段：接入基础地图交互控件，不直接引入 maplibre-gl）
 */
export function MapPage() {
  const mapRef = useRef<MapCanvasHandle | null>(null);
  const [status, setStatus] = useState<MapLifecycleStatus>('initializing');
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [tileNotice, setTileNotice] = useState<string | null>(null);
  const [interaction, setInteraction] = useState<MapInteractionState>(
    INITIAL_INTERACTION_STATE
  );
  const tileErrorCountRef = useRef(0);
  const tileNoticeShownRef = useRef(false);

  const handleStatusChange = useCallback(
    (nextStatus: MapLifecycleStatus, message?: string) => {
      setStatus(nextStatus);
      if (nextStatus === 'error') {
        setFatalError(message ?? '地图引擎初始化失败，请检查浏览器 WebGL 环境。');
      } else {
        setFatalError(null);
      }
    },
    []
  );

  const handleTileError = useCallback((info: MapTileErrorInfo) => {
    // 过滤偶发单瓦片抖动，累计失败达到阈值后才提示一次，避免正常浏览时误打扰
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
      setInteraction(nextState);
    },
    []
  );

  const handleToggleProjection = useCallback(() => {
    const nextProjection = interaction.projection === 'globe' ? 'mercator' : 'globe';
    mapRef.current?.setProjection(nextProjection);
  }, [interaction.projection]);

  const handleToggleAutoRotate = useCallback(() => {
    mapRef.current?.setAutoRotate(!interaction.isAutoRotateEnabled);
  }, [interaction.isAutoRotateEnabled]);

  const handleToggleHybrid = useCallback(() => {
    mapRef.current?.setHybridLayerVisible(!interaction.layers.showHybrid);
  }, [interaction.layers.showHybrid]);

  const handleReload = useCallback(() => {
    window.location.reload();
  }, []);

  const isUnavailable = status === 'webgl-unavailable';
  const isError = status === 'error';
  const canInteract = status === 'ready' || status === 'initializing';
  const isGlobe = interaction.projection === 'globe';
  const autoRotateDisabled = interaction.reducedMotion || !isGlobe;

  return (
    <main className={styles.page}>
      <MapCanvas
        ref={mapRef}
        onStatusChange={handleStatusChange}
        onTileError={handleTileError}
        onInteractionStateChange={handleInteractionStateChange}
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

      {canInteract && status === 'ready' ? (
        <section className={styles.quickBar} aria-label="基础地图交互控制">
          <button
            type="button"
            className={`${styles.quickBtn} ${isGlobe ? styles.quickBtnActive : ''}`}
            aria-pressed={isGlobe}
            aria-label="切换 3D 球体与 2D 平面投影"
            onClick={handleToggleProjection}
          >
            {isGlobe ? '3D 球体' : '2D 平面'}
          </button>

          <button
            type="button"
            className={`${styles.quickBtn} ${
              interaction.isAutoRotateEnabled ? styles.quickBtnActive : ''
            }`}
            aria-pressed={interaction.isAutoRotateEnabled}
            aria-label="开关地球自转"
            disabled={autoRotateDisabled}
            title={
              interaction.reducedMotion
                ? '已遵循系统减弱动态设置，停用自动旋转'
                : !isGlobe
                  ? '2D 平面模式下不启用地球自转'
                  : '切换地球慢速自转'
            }
            onClick={handleToggleAutoRotate}
          >
            {interaction.reducedMotion
              ? '自转：已停用'
              : interaction.isAutoRotateEnabled
                ? '自转：开'
                : '自转：关'}
          </button>

          <button
            type="button"
            className={`${styles.quickBtn} ${
              interaction.layers.showHybrid ? styles.quickBtnActive : ''
            }`}
            aria-pressed={interaction.layers.showHybrid}
            aria-label="开关路网与地名标注图层"
            onClick={handleToggleHybrid}
          >
            {interaction.layers.showHybrid ? '标注：开' : '标注：关'}
          </button>
        </section>
      ) : null}

      {tileNotice && canInteract ? (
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

      {canInteract ? (
        <>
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

          <div className={styles.hintPill}>
            拖拽旋转（自动暂停自转）· 支持 3D/2D 与标注切换 · Task 0.2
          </div>
        </>
      ) : null}

      {isUnavailable ? (
        <ErrorNotice
          badge="无 WebGL 环境"
          title="当前浏览器未启用 WebGL"
          description="3D 地球视图依赖 WebGL 渲染（注：MapLibre 2D 投影同样依赖 WebGL）。当前设备暂时无法初始化地球画布，完整无 WebGL 档案目录将在后续任务中接入。"
        />
      ) : null}

      {isError ? (
        <ErrorNotice
          badge="渲染异常"
          title="3D 地球初始化遇到问题"
          description="地图引擎未能正常创建或图形上下文已中断，可以尝试刷新页面重新加载。"
          detail={fatalError ?? undefined}
          actionLabel="刷新重试"
          onAction={handleReload}
        />
      ) : null}
    </main>
  );
}
