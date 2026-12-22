/**
 * 统一地球地图智能分级预加载调度器（GlobePreloadScheduler）
 * - 统一管理 P0–P5 六级资源优先级、显式页面状态机、网络并发上限与交互让位
 * - 支持相同 resourceKey 自动去重、LRU 淘汰失步重排、generation 防旧回调覆盖、动态提权（promote）、取消隔离与失败退避重试
 * - 绝不干扰 MapLibre 正常视口瓦片请求，并按设备性能与网络状况动态调整并发上限
 */

export type GlobePhaseState =
  | 'BOOT'
  | 'COVER_LOADING'
  | 'COVER_READY'
  | 'INTRO_ANIMATING'
  | 'COVER_INTERACTING'
  | 'EXPLORATION_PREPARING'
  | 'EXPLORATION_ACTIVE'
  | 'ARCHIVE_PREPARING'
  | 'ARCHIVE_ACTIVE'
  | 'BACKGROUND_IDLE';

/** 任务优先级：数值越小优先级越高（P0 最高 → P5 最低） */
export type PreloadPriority = 0 | 1 | 2 | 3 | 4 | 5;

export type PreloadResourceType =
  | 'sat-tile'
  | 'cloud-tile'
  | 'dem-probe'
  | 'image'
  | 'labels'
  | 'metadata'
  | 'maplibre-worker';

export type PreloadOwnerPage = 'cover' | 'exploration' | 'archive' | 'global';

export type PreloadTaskCategory = 'network' | 'cpu';

export type PreloadTaskStatus =
  | 'queued'
  | 'loading'
  | 'retrying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface PreloadTaskRecord {
  id: string;
  resourceKey: string;
  resourceType: PreloadResourceType;
  ownerPage: PreloadOwnerPage;
  priority: PreloadPriority;
  status: PreloadTaskStatus;
  estimatedBytes: number;
  retryCount: number;
  maxRetries: number;
  createdAt: number;
  lastUsedAt: number;
  cacheHit: boolean;
  requestController: AbortController | null;
  taskCategory: PreloadTaskCategory;
}

export interface EnqueuePreloadTaskInput {
  resourceKey: string;
  resourceType: PreloadResourceType;
  ownerPage: PreloadOwnerPage;
  priority: PreloadPriority;
  taskCategory?: PreloadTaskCategory;
  estimatedBytes?: number;
  maxRetries?: number;
  /** 可选：校验底层真实缓存是否仍然存在（用于防止 LRU 淘汰后与 completed 状态失步） */
  isCached?: () => boolean;
  execute: (signal: AbortSignal) => Promise<{ cacheHit?: boolean; bytes?: number } | void>;
}

interface InternalTask {
  record: PreloadTaskRecord;
  execute: EnqueuePreloadTaskInput['execute'];
  isCached?: () => boolean;
  generation: number;
  retryTimerId: ReturnType<typeof setTimeout> | null;
}

export interface WaitForBucketResult {
  /** 仅包含真实成功（completed）的任务数 */
  completed: number;
  failed: number;
  cancelled: number;
  pending: number;
  total: number;
  /** 已结项总数（completed + failed + cancelled），仅作状态监控不可视为成功数 */
  done: number;
  timedOut: boolean;
  allSucceeded: boolean;
}

export interface SchedulerStatsSnapshot {
  phase: GlobePhaseState;
  interacting: boolean;
  networkConcurrencyLimit: number;
  cpuConcurrencyLimit: number;
  activeNetwork: number;
  activeCpu: number;
  queuedByPriority: Record<PreloadPriority, number>;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  dedupedCount: number;
  promotedCount: number;
  retriedCount: number;
  cacheHitCount: number;
  isSlowNetwork: boolean;
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}

export function detectIsSlowNetwork(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike })
    .connection;
  if (!conn) {
    return false;
  }
  if (conn.saveData) {
    return true;
  }
  if (
    conn.effectiveType === 'slow-2g' ||
    conn.effectiveType === '2g' ||
    conn.effectiveType === '3g'
  ) {
    return true;
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.2) {
    return true;
  }
  return false;
}

export function computeAdaptiveConcurrency(): {
  network: number;
  cpu: number;
  slowNetwork: boolean;
} {
  const slowNetwork = detectIsSlowNetwork();
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
  // 科学均衡并发：桌面正常 6 并发可让 21 张全球 Z0–Z2 兜底小图在首屏 ~2s 内极速落盘，
  // 移动端收敛至 4、慢网收敛至 2，既杜绝长期黑块又不抢死浏览器连接槽位
  const network = slowNetwork ? 2 : isMobile ? 4 : 6;
  const cpu = 1;
  return { network, cpu, slowNetwork };
}

/** 构造可测、无外部强耦合的分级预加载调度器 */
export class GlobePreloadScheduler {
  private phase: GlobePhaseState = 'BOOT';
  private interacting = false;
  private resumeTimerId: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private taskSeq = 0;

  private readonly networkConcurrencyLimit: number;
  private readonly cpuConcurrencyLimit: number;
  private readonly isSlowNetwork: boolean;

  private readonly tasksByKey = new Map<string, InternalTask>();
  private readonly queue: InternalTask[] = [];
  private activeNetwork = 0;
  private activeCpu = 0;

  private completedCount = 0;
  private failedCount = 0;
  private cancelledCount = 0;
  private dedupedCount = 0;
  private promotedCount = 0;
  private retriedCount = 0;
  private cacheHitCount = 0;

  private readonly onStatsChange?: (stats: SchedulerStatsSnapshot) => void;

  constructor(options?: {
    networkConcurrency?: number;
    cpuConcurrency?: number;
    onStatsChange?: (stats: SchedulerStatsSnapshot) => void;
  }) {
    const adaptive = computeAdaptiveConcurrency();
    this.networkConcurrencyLimit = Math.max(
      1,
      Math.floor(options?.networkConcurrency ?? adaptive.network)
    );
    this.cpuConcurrencyLimit = Math.max(
      1,
      Math.floor(options?.cpuConcurrency ?? adaptive.cpu)
    );
    this.isSlowNetwork = adaptive.slowNetwork;
    this.onStatsChange = options?.onStatsChange;
  }

  getPhase(): GlobePhaseState {
    return this.phase;
  }

  isInteracting(): boolean {
    return this.interacting;
  }

  /** 状态机迁移：按真实访问阶段自动重排队列与取消已过期的低优先级预热 */
  transitionTo(nextPhase: GlobePhaseState): void {
    if (this.destroyed || this.phase === nextPhase) {
      return;
    }
    this.phase = nextPhase;

    if (nextPhase === 'EXPLORATION_ACTIVE') {
      // 用户已进入探索态：取消未启动的封面专属低优先级后台任务，将探索资源提权至 P0/P1
      this.cancelQueuedIf(
        (rec) => rec.ownerPage === 'cover' && rec.priority >= 2
      );
      this.promoteMatching(
        (rec) => rec.ownerPage === 'exploration' && rec.priority > 1,
        1
      );
    } else if (nextPhase === 'COVER_READY' || nextPhase === 'INTRO_ANIMATING') {
      this.promoteMatching(
        (rec) => rec.ownerPage === 'cover' && rec.priority > 0,
        0
      );
    }

    this.notifyAndPump();
  }

  /**
   * 交互让位控制：
   * - interacting = true：立即暂停启动新的低优先级任务（>= P2）并中止在途非全球 P3–P5 任务，保证当前视口与全球兜底底图优先
   * - interacting = false：延时 180ms 平滑恢复后台队列（避免连续滑动高频启停抖动）
   */
  setInteracting(active: boolean): void {
    if (this.destroyed) {
      return;
    }
    if (this.resumeTimerId !== null) {
      clearTimeout(this.resumeTimerId);
      this.resumeTimerId = null;
    }

    if (active) {
      this.interacting = true;
      // 交互期间仅暂停新的低优先级任务并取消在途 P3–P5；P0（Z0–Z2 全球兜底）与 P1（当前视口）继续完成
      this.abortInflightIf((rec) => rec.priority >= 3 && rec.ownerPage !== 'global');
      this.notifyStats();
      return;
    }

    this.resumeTimerId = setTimeout(() => {
      this.resumeTimerId = null;
      if (this.destroyed) return;
      this.interacting = false;
      this.notifyAndPump();
    }, 180);
  }

  /** 入队预加载任务：自动去重、检测 LRU 淘汰失步、支持更高优先级原地提权 */
  enqueue(input: EnqueuePreloadTaskInput): PreloadTaskRecord {
    const now = Date.now();
    const existing = this.tasksByKey.get(input.resourceKey);

    if (existing) {
      existing.record.lastUsedAt = now;

      // 正在执行或退避重试中的任务绝不重复创建并发请求
      if (
        existing.record.status === 'loading' ||
        existing.record.status === 'retrying'
      ) {
        this.dedupedCount += 1;
        return existing.record;
      }

      if (existing.record.status === 'completed') {
        const cacheChecker = input.isCached ?? existing.isCached;
        const stillCached = cacheChecker ? cacheChecker() : true;
        if (stillCached) {
          this.dedupedCount += 1;
          return existing.record;
        }
        // 底层缓存已被 LRU 淘汰：恢复为可重新调度状态并递增 generation，避免旧回调覆盖
        this.rearmTask(existing, input);
        return existing.record;
      }

      if (existing.record.status === 'queued') {
        this.dedupedCount += 1;
        if (input.priority < existing.record.priority) {
          existing.record.priority = input.priority;
          existing.record.ownerPage = input.ownerPage;
          this.promotedCount += 1;
          this.sortQueue();
        }
        this.pump();
        return existing.record;
      }

      // 之前 cancelled 或 failed 的任务允许按新优先级重新入队（递增 generation 隔离旧异步回调）
      this.rearmTask(existing, input);
      return existing.record;
    }

    this.taskSeq += 1;
    const record: PreloadTaskRecord = {
      id: `preload-${this.taskSeq}`,
      resourceKey: input.resourceKey,
      resourceType: input.resourceType,
      ownerPage: input.ownerPage,
      priority: input.priority,
      status: 'queued',
      estimatedBytes: input.estimatedBytes ?? 24 * 1024,
      retryCount: 0,
      maxRetries: input.maxRetries ?? 1,
      createdAt: now,
      lastUsedAt: now,
      cacheHit: false,
      requestController: null,
      taskCategory: input.taskCategory ?? 'network',
    };

    const task: InternalTask = {
      record,
      execute: input.execute,
      isCached: input.isCached,
      generation: 1,
      retryTimerId: null,
    };
    this.tasksByKey.set(input.resourceKey, task);
    this.queue.push(task);
    this.sortQueue();
    this.notifyAndPump();
    return record;
  }

  private rearmTask(task: InternalTask, input: EnqueuePreloadTaskInput): void {
    this.clearTaskRetryTimer(task);
    const idx = this.queue.indexOf(task);
    if (idx !== -1) {
      this.queue.splice(idx, 1);
    }

    task.generation += 1;
    task.record.priority = input.priority;
    task.record.ownerPage = input.ownerPage;
    task.record.status = 'queued';
    task.record.retryCount = 0;
    task.record.cacheHit = false;
    task.record.maxRetries = input.maxRetries ?? task.record.maxRetries;
    task.record.requestController = null;
    task.execute = input.execute;
    task.isCached = input.isCached ?? task.isCached;

    this.queue.push(task);
    this.sortQueue();
    this.notifyAndPump();
  }

  private clearTaskRetryTimer(task: InternalTask): void {
    if (task.retryTimerId !== null) {
      clearTimeout(task.retryTimerId);
      task.retryTimerId = null;
    }
  }

  /** 将指定资源键列表原地提权到更高优先级 */
  promoteKeys(keys: readonly string[], targetPriority: PreloadPriority): number {
    let count = 0;
    const keySet = new Set(keys);
    for (const task of this.queue) {
      if (
        keySet.has(task.record.resourceKey) &&
        task.record.status === 'queued' &&
        targetPriority < task.record.priority
      ) {
        task.record.priority = targetPriority;
        this.promotedCount += 1;
        count += 1;
      }
    }
    if (count > 0) {
      this.sortQueue();
      this.notifyAndPump();
    }
    return count;
  }

  /** 取消所有匹配条件的排队、重试与在途任务 */
  cancelMatching(predicate: (record: PreloadTaskRecord) => boolean): void {
    this.cancelQueuedIf(predicate);
    this.abortInflightIf(predicate);
    this.notifyStats();
  }

  getStats(): SchedulerStatsSnapshot {
    const queuedByPriority: Record<PreloadPriority, number> = {
      0: 0,
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 0,
    };
    for (const task of this.queue) {
      if (task.record.status === 'queued') {
        queuedByPriority[task.record.priority] += 1;
      }
    }
    return {
      phase: this.phase,
      interacting: this.interacting,
      networkConcurrencyLimit: this.networkConcurrencyLimit,
      cpuConcurrencyLimit: this.cpuConcurrencyLimit,
      activeNetwork: this.activeNetwork,
      activeCpu: this.activeCpu,
      queuedByPriority,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      cancelledCount: this.cancelledCount,
      dedupedCount: this.dedupedCount,
      promotedCount: this.promotedCount,
      retriedCount: this.retriedCount,
      cacheHitCount: this.cacheHitCount,
      isSlowNetwork: this.isSlowNetwork,
    };
  }

  /**
   * 等待当前指定 ownerPage 与优先级上限（<= maxPriority）的任务结项（含超时保护）
   * - 严格区分 completed / failed / cancelled / pending
   * - onProgress 仅报告真实成功完成数（completed），绝不将失败或取消计入成功
   */
  waitForBucket(
    ownerPage: PreloadOwnerPage,
    maxPriority: PreloadPriority,
    onProgress?: (completed: number, total: number) => void,
    timeoutMs = 2800
  ): Promise<WaitForBucketResult> {
    const tracked: PreloadTaskRecord[] = [];
    for (const task of this.tasksByKey.values()) {
      if (task.record.ownerPage === ownerPage && task.record.priority <= maxPriority) {
        tracked.push(task.record);
      }
    }
    const total = tracked.length;
    if (total === 0) {
      onProgress?.(0, 0);
      return Promise.resolve({
        completed: 0,
        failed: 0,
        cancelled: 0,
        pending: 0,
        total: 0,
        done: 0,
        timedOut: false,
        allSucceeded: true,
      });
    }

    const snapshotCounts = (): Omit<WaitForBucketResult, 'timedOut'> => {
      let completed = 0;
      let failed = 0;
      let cancelled = 0;
      for (const rec of tracked) {
        if (rec.status === 'completed') completed += 1;
        else if (rec.status === 'failed') failed += 1;
        else if (rec.status === 'cancelled') cancelled += 1;
      }
      const done = completed + failed + cancelled;
      const pending = Math.max(0, total - done);
      return {
        completed,
        failed,
        cancelled,
        pending,
        total,
        done,
        allSucceeded: completed === total,
      };
    };

    const initial = snapshotCounts();
    onProgress?.(initial.completed, total);
    if (initial.done >= total || this.destroyed) {
      return Promise.resolve({ ...initial, timedOut: false });
    }

    return new Promise((resolve) => {
      let settled = false;
      const start = Date.now();
      const timer = setInterval(() => {
        if (settled) return;
        const counts = snapshotCounts();
        onProgress?.(counts.completed, total);
        if (counts.done >= total || this.destroyed) {
          settled = true;
          clearInterval(timer);
          resolve({ ...counts, timedOut: false });
          return;
        }
        if (Date.now() - start >= timeoutMs) {
          settled = true;
          clearInterval(timer);
          resolve({ ...counts, timedOut: true });
        }
      }, 60);
    });
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    if (this.resumeTimerId !== null) {
      clearTimeout(this.resumeTimerId);
      this.resumeTimerId = null;
    }
    this.cancelQueuedIf(() => true);
    this.abortInflightIf(() => true);
    for (const task of this.tasksByKey.values()) {
      this.clearTaskRetryTimer(task);
    }
    this.tasksByKey.clear();
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => {
      if (a.record.priority !== b.record.priority) {
        return a.record.priority - b.record.priority;
      }
      return a.record.createdAt - b.record.createdAt;
    });
  }

  private promoteMatching(
    predicate: (record: PreloadTaskRecord) => boolean,
    targetPriority: PreloadPriority
  ): void {
    let changed = false;
    for (const task of this.queue) {
      if (
        task.record.status === 'queued' &&
        predicate(task.record) &&
        targetPriority < task.record.priority
      ) {
        task.record.priority = targetPriority;
        this.promotedCount += 1;
        changed = true;
      }
    }
    if (changed) {
      this.sortQueue();
    }
  }

  private cancelQueuedIf(predicate: (record: PreloadTaskRecord) => boolean): void {
    for (let i = this.queue.length - 1; i >= 0; i -= 1) {
      const task = this.queue[i];
      if (predicate(task.record)) {
        this.clearTaskRetryTimer(task);
        task.generation += 1;
        task.record.status = 'cancelled';
        this.cancelledCount += 1;
        this.queue.splice(i, 1);
      }
    }
  }

  private abortInflightIf(predicate: (record: PreloadTaskRecord) => boolean): void {
    for (const task of this.tasksByKey.values()) {
      if (
        (task.record.status === 'loading' || task.record.status === 'retrying') &&
        predicate(task.record)
      ) {
        this.clearTaskRetryTimer(task);
        task.generation += 1;
        task.record.status = 'cancelled';
        task.record.requestController?.abort();
        task.record.requestController = null;
        this.cancelledCount += 1;
      }
    }
  }

  private notifyAndPump(): void {
    this.pump();
    this.notifyStats();
  }

  private notifyStats(): void {
    this.onStatsChange?.(this.getStats());
  }

  private pump(): void {
    if (this.destroyed || this.queue.length === 0) {
      return;
    }

    let i = 0;
    while (i < this.queue.length) {
      const task = this.queue[i];
      const rec = task.record;

      // 拖动/缩放期间仅允许 P0/P1 关键与交互方向任务运行，主动给当前视口让位
      if (this.interacting && rec.priority >= 2) {
        i += 1;
        continue;
      }

      const isCpu = rec.taskCategory === 'cpu';
      if (isCpu && this.activeCpu >= this.cpuConcurrencyLimit) {
        i += 1;
        continue;
      }
      if (!isCpu && this.activeNetwork >= this.networkConcurrencyLimit) {
        i += 1;
        continue;
      }

      // 弹出执行
      this.queue.splice(i, 1);
      this.startTask(task);
    }
  }

  private startTask(task: InternalTask): void {
    const rec = task.record;
    const isCpu = rec.taskCategory === 'cpu';
    const controller = new AbortController();
    const myGeneration = task.generation;
    rec.status = 'loading';
    rec.requestController = controller;
    rec.lastUsedAt = Date.now();

    if (isCpu) this.activeCpu += 1;
    else this.activeNetwork += 1;

    let slotReleased = false;
    const releaseSlot = () => {
      if (slotReleased) {
        return;
      }
      slotReleased = true;
      if (task.generation === myGeneration) {
        rec.requestController = null;
      }
      if (isCpu) this.activeCpu = Math.max(0, this.activeCpu - 1);
      else this.activeNetwork = Math.max(0, this.activeNetwork - 1);
      this.notifyAndPump();
    };
    const onAbortRelease = () => {
      releaseSlot();
    };
    controller.signal.addEventListener('abort', onAbortRelease, { once: true });

    Promise.resolve()
      .then(() => {
        if (this.destroyed || controller.signal.aborted || task.generation !== myGeneration) {
          throw new Error('Task superseded before start');
        }
        return task.execute(controller.signal);
      })
      .then((result) => {
        if (
          this.destroyed ||
          controller.signal.aborted ||
          task.generation !== myGeneration ||
          rec.status === 'cancelled'
        ) {
          return;
        }
        rec.status = 'completed';
        rec.cacheHit = Boolean(result?.cacheHit);
        if (result?.bytes && result.bytes > 0) {
          rec.estimatedBytes = result.bytes;
        }
        if (rec.cacheHit) {
          this.cacheHitCount += 1;
        }
        this.completedCount += 1;
      })
      .catch(() => {
        if (
          this.destroyed ||
          controller.signal.aborted ||
          task.generation !== myGeneration ||
          rec.status === 'cancelled'
        ) {
          return;
        }
        // 非取消类错误按有限次数退避重试，绝不让失败任务永久阻塞
        if (rec.retryCount < rec.maxRetries) {
          rec.retryCount += 1;
          this.retriedCount += 1;
          rec.status = 'retrying';
          this.clearTaskRetryTimer(task);
          task.retryTimerId = setTimeout(() => {
            task.retryTimerId = null;
            if (
              !this.destroyed &&
              task.generation === myGeneration &&
              rec.status === 'retrying'
            ) {
              rec.status = 'queued';
              this.queue.push(task);
              this.sortQueue();
              this.notifyAndPump();
            }
          }, 260 * rec.retryCount);
          return;
        }
        rec.status = 'failed';
        this.failedCount += 1;
      })
      .finally(() => {
        controller.signal.removeEventListener('abort', onAbortRelease);
        releaseSlot();
      });
  }
}
