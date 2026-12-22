import {
  prewarm as prewarmMapLibreWorker,
  setWorkerUrl,
} from 'maplibre-gl';
import mapLibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { GlobePreloadScheduler } from './globePreloadScheduler';

/**
 * 全局地图共享资源预热（不创建 Map / WebGL 上下文 / 隐藏地图）。
 * - 只通过 MapLibre 公开的 prewarm() 提前创建并保活全局 Worker 池
 * - 地图页之外的预热任务进入既有 GlobePreloadScheduler（P5 / global），不另起队列
 * - MapController 首次进入时也调用同一个幂等入口：即使空闲预热尚未触发，也会把 Worker 钉在会话级
 */

export type GlobalMapPrewarmStatus =
  | 'idle'
  | 'scheduled'
  | 'queued'
  | 'warming'
  | 'ready'
  | 'skipped'
  | 'failed';

export type GlobalMapPrewarmSource = 'idle' | 'map-entry';

export interface GlobalMapPrewarmStats {
  status: GlobalMapPrewarmStatus;
  source: GlobalMapPrewarmSource | null;
  attemptCount: number;
  scheduledAt: number | null;
  invokedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  reason: string | null;
  error: string | null;
}

interface NavigatorWithResourceHints extends Navigator {
  deviceMemory?: number;
  connection?: {
    saveData?: boolean;
    effectiveType?: string;
    downlink?: number;
  };
}

export const GLOBAL_MAP_WORKER_PREWARM_KEY = 'maplibre:shared-worker-prewarm';
const GLOBAL_PREWARM_IDLE_TIMEOUT_MS = 2500;
const GLOBAL_PREWARM_FALLBACK_DELAY_MS = 1200;
const LOW_MEMORY_SKIP_GB = 2;

const prewarmState: GlobalMapPrewarmStats = {
  status: 'idle',
  source: null,
  attemptCount: 0,
  scheduledAt: null,
  invokedAt: null,
  finishedAt: null,
  durationMs: null,
  reason: null,
  error: null,
};

let backgroundScheduler: GlobePreloadScheduler | null = null;
let pendingTriggerCancel: (() => void) | null = null;
let mapLibreWorkerUrlConfigured = false;

function configureMapLibreWorkerUrl(): void {
  if (mapLibreWorkerUrlConfigured) {
    return;
  }
  // MapLibre 6 的 ESM Worker URL 相对主模块解析，经 Vite 打包/预构建后会失配；
  // 使用 Vite ?url 资源并把显式 URL 在 prewarm()/首个 Map 之前交给 MapLibre。
  setWorkerUrl(mapLibreWorkerUrl);
  mapLibreWorkerUrlConfigured = true;
}

function detectGlobalPrewarmSkipReason(): string | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return 'non-browser';
  }
  if (typeof Worker === 'undefined') {
    return 'worker-unavailable';
  }
  const nav = navigator as NavigatorWithResourceHints;
  if (nav.connection?.saveData) {
    return 'save-data';
  }
  if (
    typeof nav.deviceMemory === 'number' &&
    nav.deviceMemory > 0 &&
    nav.deviceMemory < LOW_MEMORY_SKIP_GB
  ) {
    return 'low-memory';
  }
  return null;
}

function cancelPendingTrigger(): void {
  const cancel = pendingTriggerCancel;
  pendingTriggerCancel = null;
  if (cancel) {
    cancel();
  }
}

function markPrewarmSkipped(reason: string): void {
  prewarmState.status = 'skipped';
  prewarmState.reason = reason;
  publishGlobalPrewarmDiagnostics();
}

export function getGlobalMapPrewarmStats(): GlobalMapPrewarmStats & {
  scheduler: ReturnType<GlobePreloadScheduler['getStats']> | null;
} {
  return {
    ...prewarmState,
    scheduler: backgroundScheduler ? backgroundScheduler.getStats() : null,
  };
}

function publishGlobalPrewarmDiagnostics(): void {
  if (typeof window === 'undefined') {
    return;
  }
  const w = window as Window & {
    __GLOBE_RUNTIME_DIAG__?: Record<string, unknown>;
  };
  w.__GLOBE_RUNTIME_DIAG__ = {
    ...(w.__GLOBE_RUNTIME_DIAG__ ?? {}),
    globalPrewarm: getGlobalMapPrewarmStats(),
  };
}

function getBackgroundPrewarmScheduler(): GlobePreloadScheduler {
  if (!backgroundScheduler) {
    backgroundScheduler = new GlobePreloadScheduler({
      onStatsChange: () => publishGlobalPrewarmDiagnostics(),
    });
    backgroundScheduler.transitionTo('BACKGROUND_IDLE');
  }
  return backgroundScheduler;
}

/**
 * 实际触发原生 prewarm。MapLibre 6 下先由 configureMapLibreWorkerUrl() 指定 Vite 产物 URL；
 * 不覆盖 workerCount，全局预热与 MapController 共用同一个 maplibre-gl 模块和 WorkerPool。
 */
function invokeMapLibreWorkerPrewarm(source: GlobalMapPrewarmSource): boolean {
  configureMapLibreWorkerUrl();
  if (prewarmState.status === 'ready') {
    return true;
  }

  cancelPendingTrigger();
  prewarmState.status = 'warming';
  prewarmState.source = source;
  prewarmState.reason = null;
  prewarmState.error = null;
  prewarmState.attemptCount += 1;
  publishGlobalPrewarmDiagnostics();

  const startedAt = performance.now();
  try {
    prewarmMapLibreWorker();
    const finishedAt = performance.now();
    prewarmState.status = 'ready';
    prewarmState.invokedAt = Date.now();
    prewarmState.finishedAt = Date.now();
    prewarmState.durationMs = Number(Math.max(0, finishedAt - startedAt).toFixed(2));
    publishGlobalPrewarmDiagnostics();
    return true;
  } catch (error) {
    prewarmState.status = 'failed';
    prewarmState.error = error instanceof Error ? error.message : String(error);
    prewarmState.invokedAt = Date.now();
    prewarmState.finishedAt = Date.now();
    prewarmState.durationMs = Number(Math.max(0, performance.now() - startedAt).toFixed(2));
    publishGlobalPrewarmDiagnostics();
    console.warn('[map-prewarm] MapLibre 共享 Worker 预热失败（不影响地图正常初始化）：', error);
    return false;
  }
}

function armIdleTrigger(): void {
  if (prewarmState.status !== 'scheduled' || typeof window === 'undefined') {
    return;
  }
  if (document.visibilityState === 'hidden') {
    // 页面隐藏时 requestIdleCallback 会被大幅节流；恢复到前台后再等待空闲，不丢任务。
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        pendingTriggerCancel = null;
        armIdleTrigger();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    pendingTriggerCancel = () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
    return;
  }

  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(
      () => {
        pendingTriggerCancel = null;
        runScheduledPrewarm();
      },
      { timeout: GLOBAL_PREWARM_IDLE_TIMEOUT_MS }
    );
    pendingTriggerCancel = () => window.cancelIdleCallback(id);
  } else {
    // Safari 等不支持 requestIdleCallback 的浏览器：只做一次延迟降级，任务仍进入同一 P5 调度器。
    const id = window.setTimeout(() => {
      pendingTriggerCancel = null;
      runScheduledPrewarm();
    }, GLOBAL_PREWARM_FALLBACK_DELAY_MS);
    pendingTriggerCancel = () => window.clearTimeout(id);
  }
}

function runScheduledPrewarm(): void {
  if (prewarmState.status !== 'scheduled' || typeof window === 'undefined') {
    return;
  }
  const skipReason = detectGlobalPrewarmSkipReason();
  if (skipReason) {
    markPrewarmSkipped(skipReason);
    return;
  }
  if (document.visibilityState === 'hidden') {
    armIdleTrigger();
    return;
  }

  prewarmState.status = 'queued';
  publishGlobalPrewarmDiagnostics();
  const scheduler = getBackgroundPrewarmScheduler();
  scheduler.enqueue({
    resourceKey: GLOBAL_MAP_WORKER_PREWARM_KEY,
    resourceType: 'maplibre-worker',
    ownerPage: 'global',
    priority: 5,
    taskCategory: 'cpu',
    estimatedBytes: 0,
    maxRetries: 1,
    execute: async (signal) => {
      if (signal.aborted) {
        const aborted = new Error('MapLibre Worker prewarm aborted');
        aborted.name = 'AbortError';
        throw aborted;
      }
      if (prewarmState.status === 'ready') {
        return { cacheHit: true };
      }
      const invoked = invokeMapLibreWorkerPrewarm('idle');
      if (!invoked) {
        throw new Error(prewarmState.error ?? 'MapLibre Worker prewarm failed');
      }
      return { cacheHit: false };
    },
  });
}

/**
 * App 挂载后调用一次：等当前页面 load 完成，再在浏览器空闲时通过既有 P0–P5 调度器执行 P5 Worker 预热。
 * 多次调用幂等；省流量 / 低内存 / 不支持 Worker 时直接跳过，不抛错、不阻塞首屏。
 */
export function scheduleGlobalMapPrewarm(): void {
  configureMapLibreWorkerUrl();
  if (prewarmState.status !== 'idle' || typeof window === 'undefined') {
    return;
  }
  const skipReason = detectGlobalPrewarmSkipReason();
  if (skipReason) {
    markPrewarmSkipped(skipReason);
    return;
  }

  prewarmState.status = 'scheduled';
  prewarmState.scheduledAt = Date.now();
  publishGlobalPrewarmDiagnostics();

  const beginAfterLoad = () => {
    if (prewarmState.status !== 'scheduled') {
      return;
    }
    armIdleTrigger();
  };

  if (document.readyState === 'complete') {
    beginAfterLoad();
    return;
  }

  const onLoad = () => {
    window.removeEventListener('load', onLoad);
    pendingTriggerCancel = null;
    beginAfterLoad();
  };
  window.addEventListener('load', onLoad, { once: true });
  pendingTriggerCancel = () => window.removeEventListener('load', onLoad);
}

/**
 * MapController 创建真正地图实例前的幂等兜底：不等后台空闲任务，立即复用/创建并钉住共享 Worker。
 * 原生 prewarm() 对同一个 PRELOAD_POOL_ID 再次 acquire 是幂等的，不会重复创建 Worker。
 */
export function prewarmMapLibreWorkerForMapEntry(): void {
  configureMapLibreWorkerUrl();
  if (typeof window === 'undefined') {
    return;
  }
  const skipReason = detectGlobalPrewarmSkipReason();
  if (skipReason) {
    if (prewarmState.status !== 'ready') {
      cancelPendingTrigger();
      markPrewarmSkipped(skipReason);
    }
    return;
  }
  if (prewarmState.status === 'ready') {
    return;
  }
  invokeMapLibreWorkerPrewarm('map-entry');
}

if (import.meta.hot) {
  // 模块热替换只重置本模块的调度状态；原生 prewarm() 的 PRELOAD_POOL_ID 幂等键会复用已有 Worker。
  import.meta.hot.dispose(() => {
    cancelPendingTrigger();
    backgroundScheduler?.destroy();
    backgroundScheduler = null;
    prewarmState.status = 'idle';
    prewarmState.source = null;
    prewarmState.reason = null;
    prewarmState.error = null;
  });
}
