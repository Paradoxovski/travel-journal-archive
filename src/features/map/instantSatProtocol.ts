import {
  addProtocol,
  removeProtocol,
  type AddProtocolAction,
  type RequestParameters,
} from 'maplibre-gl';

/** 自定义卫星底图协议名（统一采用标准 XYZ 坐标系：instant-sat://{z}/{x}/{y}） */
export const INSTANT_SAT_PROTOCOL = 'instant-sat';
export const INSTANT_SAT_TILE_URL_TEMPLATE = `${INSTANT_SAT_PROTOCOL}://{z}/{x}/{y}`;

/** Z3–Z18 默认双上限内存缓存配置（处于工程拆解建议的 256–384 条 / 32–48 MB 区间） */
export const DEFAULT_CACHE_MAX_ENTRIES = 320;
export const DEFAULT_CACHE_MAX_BYTES = 40 * 1024 * 1024; // 40 MiB
/** 跨路由复用的会话缓存最长保留 10 分钟；命中仍按 LRU 刷新，过期瓦片自动回退网络 */
export const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;

/** Z0–Z2 全球基础瓦片独立常驻保护集合上限（1+4+16 = 21 张，实测约 224 KiB，留足 2 MiB 安全上限） */
export const BASE_PIN_MAX_ZOOM = 2;
export const BASE_PIN_MAX_ENTRIES = 21;
export const BASE_PIN_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB

/** 集中管理的单次请求超时与有限退避重试参数 */
export interface TileTimeoutConfig {
  baseZoomMax: number;
  baseTimeoutMs: number;
  detailTimeoutMs: number;
  slowNetworkDetailTimeoutMs: number;
  baseMaxRetries: number;
  detailMaxRetries: number;
  retryDelaysMs: readonly number[];
}

export const DEFAULT_TILE_TIMEOUT_CONFIG: TileTimeoutConfig = {
  baseZoomMax: BASE_PIN_MAX_ZOOM,
  baseTimeoutMs: 4500,
  detailTimeoutMs: 6000,
  slowNetworkDetailTimeoutMs: 8000,
  baseMaxRetries: 2,
  detailMaxRetries: 1,
  retryDelaysMs: [300, 800],
};

/**
 * 合规 Z0–Z2 静态低层级底图默认开关：
 * 当前仓库尚未交付经许可核实的 public/tiles/z0-z2/{z}/{x}/{y}.webp，
 * 默认置为 null 以避免向不存在路径产生 404，待底图许可确认并落盘后配置为 '/tiles/z0-z2' 即可启用。
 */
export const DEFAULT_LOCAL_Z0_Z2_BASE_PATH: string | null = null;

/** 标准 XYZ（Slippy Map，y 自北向南）瓦片坐标 */
export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export interface InstantSatProtocolOptions {
  /** 普通 LRU 最大缓存条目数上限（默认 320，不含 Z0–Z2 独立保护集合） */
  maxEntries?: number;
  /** 普通 LRU 最大缓存总字节数上限（默认 40 MiB，不含 Z0–Z2 独立保护集合） */
  maxBytes?: number;
  /** Z0–Z2 独立保护集合字节上限（默认 2 MiB） */
  basePinMaxBytes?: number;
  /** 超时与重试配置覆盖（用于测试或按网络条件调优） */
  timeoutConfig?: Partial<TileTimeoutConfig>;
  /** 显式弱网标记（未传时按 navigator.connection 自动检测） */
  isSlowNetwork?: boolean;
  /** 经许可核实后的 Z0–Z2 本地静态目录前缀（如 '/tiles/z0-z2'），null 表示暂不探测本地目录 */
  localZ0Z2BasePath?: string | null;
  /** 可注入的 fetch 实现（用于单元测试与自定义网络层） */
  fetchImpl?: typeof fetch;
  /** 可注入的协议注册函数（默认使用 maplibre-gl addProtocol） */
  addProtocolImpl?: (customProtocol: string, loadFn: AddProtocolAction) => void;
  /** 可注入的协议注销函数（默认使用 maplibre-gl removeProtocol） */
  removeProtocolImpl?: (customProtocol: string) => void;
  /** 会话级内存缓存有效期（默认 10 分钟，避免跨路由长期保留陈旧瓦片） */
  cacheTtlMs?: number;
  /** 可注入时钟，便于验证缓存过期策略 */
  nowImpl?: () => number;
}

export interface InstantSatCacheStats {
  entryCount: number;
  totalBytes: number;
  lruEntryCount: number;
  lruBytes: number;
  pinnedEntryCount: number;
  pinnedBytes: number;
  maxEntries: number;
  maxBytes: number;
  inflightCount: number;
  cacheHits: number;
  cacheMisses: number;
  evictions: number;
  dedupedRequests: number;
  succeededRequests: number;
  failedRequests: number;
  cancelledRequests: number;
  timedOutRequests: number;
  retriedRequests: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  protectedKeyCount: number;
  isRegistered: boolean;
  refCount: number;
  localZ0Z2Enabled: boolean;
  cacheTtlMs: number;
  oldestEntryAgeMs: number | null;
}

export interface ReleaseInstantSatOptions {
  /** true：路由切换但 SPA 会话仍存活时保留已完成瓦片；false/缺省：注销并清空全部缓存 */
  retainCache?: boolean;
}

export interface FetchInstantSatOptions {
  /** urgent = MapLibre 当前视口正常请求；preload = 后台预热请求 */
  priority?: 'urgent' | 'preload';
  /** 非取消瞬时错误的最大重试次数（默认 Z0–Z2=2, Z3+=1） */
  maxRetries?: number;
}

interface WaiterEntry {
  resolve: (buffer: ArrayBuffer) => void;
  reject: (reason: unknown) => void;
  cleanupAbortListener: () => void;
}

interface InflightEntry {
  upstreamController: AbortController;
  activeAttemptController: AbortController | null;
  activeAttemptReject: ((reason: Error) => void) | null;
  activeTimeoutId: ReturnType<typeof setTimeout> | null;
  retryTimerId: ReturnType<typeof setTimeout> | null;
  attemptSeq: number;
  settled: boolean;
  waiters: Set<WaiterEntry>;
}

const INSTANT_SAT_URL_PATTERN = /^instant-sat:\/\/(\d+)\/(\d+)\/(\d+)$/;

/** 构造标准 AbortError，确保各运行时判断一致 */
export function createAbortError(message = 'Tile request aborted'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/** 构造标准 TimeoutError，与主动取消 AbortError 明确区分 */
export function createTimeoutError(message = 'Tile request timed out'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'TimeoutError');
  }
  const error = new Error(message);
  error.name = 'TimeoutError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError';
}

/** 仅对适合重试的 HTTP 状态码进行有限重试（排除 400/401/403/404 等永久错误） */
export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

class HttpTileError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(status: number, key: string) {
    super(`Satellite tile fetch failed (${status}) for ${key}`);
    this.name = 'HttpTileError';
    this.status = status;
    this.retryable = isRetryableHttpStatus(status);
  }
}

/** 校验并解析 instant-sat://{z}/{x}/{y}（标准 XYZ 坐标系） */
export function parseInstantSatUrl(url: string): TileCoord {
  const match = INSTANT_SAT_URL_PATTERN.exec(url);
  if (!match) {
    throw new Error(`Invalid instant-sat tile URL: ${url}`);
  }

  const z = Number.parseInt(match[1], 10);
  const x = Number.parseInt(match[2], 10);
  const y = Number.parseInt(match[3], 10);

  if (!Number.isInteger(z) || z < 0 || z > 18) {
    throw new Error(`Tile zoom out of range [0, 18]: ${z}`);
  }

  const maxIndex = 2 ** z;
  if (!Number.isInteger(x) || x < 0 || x >= maxIndex) {
    throw new Error(`Tile x out of range [0, ${maxIndex - 1}] for z=${z}: ${x}`);
  }
  if (!Number.isInteger(y) || y < 0 || y >= maxIndex) {
    throw new Error(`Tile y out of range [0, ${maxIndex - 1}] for z=${z}: ${y}`);
  }

  return { z, x, y };
}

/** 生成标准 XYZ 缓存键 */
export function formatTileKey(coord: TileCoord): string {
  return `${coord.z}/${coord.x}/${coord.y}`;
}

/** 判断坐标是否属于经验证的全球 Z0–Z2 基础瓦片（唯一 1+4+16 = 21 张） */
export function isBasePinCoord(coord: TileCoord): boolean {
  if (
    !Number.isInteger(coord.z) ||
    coord.z < 0 ||
    coord.z > BASE_PIN_MAX_ZOOM
  ) {
    return false;
  }
  const maxIndex = 1 << coord.z;
  return (
    Number.isInteger(coord.x) &&
    coord.x >= 0 &&
    coord.x < maxIndex &&
    Number.isInteger(coord.y) &&
    coord.y >= 0 &&
    coord.y < maxIndex
  );
}

/** 生成经许可核实后的 Z0–Z2 静态底图 URL（标准 XYZ：{z}/{x}/{y}.webp） */
export function buildLocalZ0Z2Url(basePath: string, coord: TileCoord): string {
  const normalizedBase = basePath.replace(/\/+$/, '');
  return `${normalizedBase}/${coord.z}/${coord.x}/${coord.y}.webp`;
}

/**
 * 将标准 XYZ 瓦片坐标映射为 Esri ArcGIS REST 瓦片 URL（{z}/{y}/{x}）
 * 按 (x + y + attempt) 奇偶在 server / services 双主机间均衡并在重试时自动切至备主机
 */
export function buildEsriSatelliteUrl(coord: TileCoord, attempt = 0): string {
  const host =
    ((coord.x + coord.y + attempt) & 1) === 0
      ? 'server.arcgisonline.com'
      : 'services.arcgisonline.com';
  return `https://${host}/ArcGIS/rest/services/World_Imagery/MapServer/tile/${coord.z}/${coord.y}/${coord.x}`;
}

function detectSlowNetworkRuntime(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const conn = (
    navigator as Navigator & {
      connection?: {
        saveData?: boolean;
        effectiveType?: string;
        downlink?: number;
      };
    }
  ).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  if (
    conn.effectiveType === 'slow-2g' ||
    conn.effectiveType === '2g' ||
    conn.effectiveType === '3g'
  ) {
    return true;
  }
  return typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.2;
}

/**
 * instant-sat:// 协议与瓦片缓存核心管理器
 * - 单次注册守卫 + 引用计数（兼容 React StrictMode 双挂载与 Vite HMR dispose）
 * - Z0–Z2 全球基础瓦片独立常驻保护集合（basePinCache，严格去重且不与普通 LRU 重复存储）
 * - Z3+ 条目数 + 总字节数双上限 LRU 内存缓存
 * - 多等待者共享在途请求、独立单次 attempt 超时保护、有限退避重试与取消隔离
 */
export class InstantSatProtocolManager {
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly cacheTtlMs: number;
  private readonly nowImpl: () => number;
  private readonly basePinMaxBytes: number;
  private readonly timeoutConfig: TileTimeoutConfig;
  private readonly explicitSlowNetwork: boolean | undefined;
  private localZ0Z2BasePath: string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly addProtocolImpl: (
    customProtocol: string,
    loadFn: AddProtocolAction
  ) => void;
  private readonly removeProtocolImpl: (customProtocol: string) => void;

  /** 独立保护集合：仅保存经过验证的 Z0–Z2 全球基础瓦片（最多 21 张） */
  private readonly basePinCache = new Map<string, ArrayBuffer>();
  private basePinBytes = 0;

  /** 普通 LRU 缓存：保存 Z3+ 瓦片 */
  private readonly cache = new Map<string, ArrayBuffer>();
  private readonly cacheTimestamps = new Map<string, number>();
  private totalBytes = 0;
  private readonly inflight = new Map<string, InflightEntry>();
  private protectedKeys = new Set<string>();
  private cacheHits = 0;
  private cacheMisses = 0;
  private evictions = 0;
  private dedupedRequests = 0;
  private succeededRequests = 0;
  private failedRequests = 0;
  private cancelledRequests = 0;
  private timedOutRequests = 0;
  private retriedRequests = 0;
  private latencySamples: number[] = [];
  private registered = false;
  private refCount = 0;

  constructor(options: InstantSatProtocolOptions = {}) {
    const maxEntries = options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
    const maxBytes = options.maxBytes ?? DEFAULT_CACHE_MAX_BYTES;
    const basePinMaxBytes = options.basePinMaxBytes ?? BASE_PIN_MAX_BYTES;
    if (!Number.isFinite(maxEntries) || maxEntries < 1) {
      throw new Error(`Invalid maxEntries: ${maxEntries}`);
    }
    if (!Number.isFinite(maxBytes) || maxBytes < 1) {
      throw new Error(`Invalid maxBytes: ${maxBytes}`);
    }
    if (!Number.isFinite(basePinMaxBytes) || basePinMaxBytes < 1) {
      throw new Error(`Invalid basePinMaxBytes: ${basePinMaxBytes}`);
    }

    this.maxEntries = Math.floor(maxEntries);
    this.maxBytes = Math.floor(maxBytes);
    this.cacheTtlMs =
      typeof options.cacheTtlMs === 'number' &&
      Number.isFinite(options.cacheTtlMs) &&
      options.cacheTtlMs > 0
        ? options.cacheTtlMs
        : DEFAULT_CACHE_TTL_MS;
    this.nowImpl = options.nowImpl ?? (() => Date.now());
    this.basePinMaxBytes = Math.floor(basePinMaxBytes);
    this.timeoutConfig = {
      ...DEFAULT_TILE_TIMEOUT_CONFIG,
      ...options.timeoutConfig,
      retryDelaysMs:
        options.timeoutConfig?.retryDelaysMs ??
        DEFAULT_TILE_TIMEOUT_CONFIG.retryDelaysMs,
    };
    this.explicitSlowNetwork = options.isSlowNetwork;
    this.localZ0Z2BasePath = options.localZ0Z2BasePath ?? DEFAULT_LOCAL_Z0_Z2_BASE_PATH;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.addProtocolImpl = options.addProtocolImpl ?? addProtocol;
    this.removeProtocolImpl = options.removeProtocolImpl ?? removeProtocol;
  }

  /** 更新经许可确认的 Z0–Z2 本地静态目录路径（null 表示停用本地探测） */
  setLocalZ0Z2BasePath(basePath: string | null): void {
    this.localZ0Z2BasePath = basePath;
  }

  /**
   * 单次注册守卫：已注册时幂等跳过并返回 false，首次注册返回 true
   */
  register(): boolean {
    if (this.registered) {
      return false;
    }
    this.addProtocolImpl(INSTANT_SAT_PROTOCOL, this.handleProtocolRequest);
    this.registered = true;
    return true;
  }

  /**
   * 面向组件/控制器生命周期的获取接口（引用计数 +1，仅首次实际注册协议）
   * 在 React StrictMode 双挂载下可安全配对 acquire/release
   */
  acquire(): void {
    this.refCount += 1;
    this.register();
  }

  /**
   * 与 acquire 配对的释放接口
   * - 默认：引用归零时注销协议、中止在途并清空缓存（适合失败/显式归还）
   * - retainCache=true：只注销协议与中止在途，保留已完成且未过期的会话缓存供下次进入复用
   */
  release(options: ReleaseInstantSatOptions = {}): void {
    if (this.refCount > 0) {
      this.refCount -= 1;
    }
    if (this.refCount === 0) {
      if (options.retainCache) {
        this.suspendForSession();
      } else {
        this.unregister();
      }
    }
  }

  private suspendForSession(): void {
    if (this.registered) {
      this.removeProtocolImpl(INSTANT_SAT_PROTOCOL);
      this.registered = false;
    }
    this.abortAllInflight();
    this.protectedKeys.clear();
    this.pruneExpiredCache();
  }

  /**
   * 强制注销协议、中止所有在途请求并清空缓存（用于显式清理与 Vite HMR dispose）
   */
  unregister(): boolean {
    const wasRegistered = this.registered;
    if (this.registered) {
      this.removeProtocolImpl(INSTANT_SAT_PROTOCOL);
      this.registered = false;
    }
    this.refCount = 0;
    this.abortAllInflight();
    this.protectedKeys.clear();
    this.clearCache();
    this.protectedKeys.clear();
    return wasRegistered;
  }

  isRegistered(): boolean {
    return this.registered;
  }

  clearCache(): void {
    this.basePinCache.clear();
    this.basePinBytes = 0;
    this.cache.clear();
    this.cacheTimestamps.clear();
    this.totalBytes = 0;
  }

  /** 更新当前视口受保护热瓦片键集合，防止后台预加载把用户正在查看的瓦片挤出缓存 */
  setProtectedKeys(keys: Iterable<string>): void {
    this.protectedKeys = new Set(keys);
  }

  /** 判断指定瓦片是否真实存在于内存缓存（覆盖独立 Z0–Z2 保护集合与普通 LRU） */
  hasCached(coord: TileCoord): boolean {
    return this.hasCachedTile(formatTileKey(coord));
  }

  /** 按标准 XYZ 缓存键（如 "2/1/1"）检查缓存是否真实存在且字节有效 */
  hasCachedTile(key: string): boolean {
    const pinned = this.basePinCache.get(key);
    if (pinned && pinned.byteLength > 0) {
      return true;
    }
    const cached = this.getFreshCached(key);
    return Boolean(cached && cached.byteLength > 0);
  }

  private deleteCachedEntry(key: string): void {
    const existing = this.cache.get(key);
    if (!existing) {
      return;
    }
    this.cache.delete(key);
    this.cacheTimestamps.delete(key);
    this.totalBytes -= existing.byteLength;
  }

  private getFreshCached(key: string): ArrayBuffer | undefined {
    const cached = this.cache.get(key);
    if (!cached) {
      return undefined;
    }
    const cachedAt = this.cacheTimestamps.get(key);
    if (cachedAt === undefined || this.nowImpl() - cachedAt > this.cacheTtlMs) {
      this.deleteCachedEntry(key);
      return undefined;
    }
    return cached;
  }

  private pruneExpiredCache(): void {
    const now = this.nowImpl();
    for (const [key, cachedAt] of this.cacheTimestamps) {
      if (now - cachedAt > this.cacheTtlMs) {
        this.deleteCachedEntry(key);
      }
    }
  }

  private getDefaultTimeoutMs(coord: TileCoord): number {
    if (coord.z <= this.timeoutConfig.baseZoomMax) {
      return this.timeoutConfig.baseTimeoutMs;
    }
    const slow = this.explicitSlowNetwork ?? detectSlowNetworkRuntime();
    return slow
      ? this.timeoutConfig.slowNetworkDetailTimeoutMs
      : this.timeoutConfig.detailTimeoutMs;
  }

  private getDefaultMaxRetries(coord: TileCoord): number {
    return coord.z <= this.timeoutConfig.baseZoomMax
      ? this.timeoutConfig.baseMaxRetries
      : this.timeoutConfig.detailMaxRetries;
  }

  private recordLatency(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.latencySamples.push(ms);
    if (this.latencySamples.length > 240) {
      this.latencySamples.shift();
    }
  }

  private computePercentile(p: number): number {
    if (this.latencySamples.length === 0) return 0;
    const sorted = this.latencySamples.slice().sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
    return Number(sorted[idx].toFixed(1));
  }

  getStats(): InstantSatCacheStats {
    this.pruneExpiredCache();
    let oldestCachedAt: number | null = null;
    for (const cachedAt of this.cacheTimestamps.values()) {
      if (oldestCachedAt === null || cachedAt < oldestCachedAt) {
        oldestCachedAt = cachedAt;
      }
    }
    const avgLatencyMs =
      this.latencySamples.length > 0
        ? Number(
            (
              this.latencySamples.reduce((sum, v) => sum + v, 0) /
              this.latencySamples.length
            ).toFixed(1)
          )
        : 0;
    return {
      entryCount: this.basePinCache.size + this.cache.size,
      totalBytes: this.basePinBytes + this.totalBytes,
      lruEntryCount: this.cache.size,
      lruBytes: this.totalBytes,
      pinnedEntryCount: this.basePinCache.size,
      pinnedBytes: this.basePinBytes,
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
      inflightCount: this.inflight.size,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      evictions: this.evictions,
      dedupedRequests: this.dedupedRequests,
      succeededRequests: this.succeededRequests,
      failedRequests: this.failedRequests,
      cancelledRequests: this.cancelledRequests,
      timedOutRequests: this.timedOutRequests,
      retriedRequests: this.retriedRequests,
      avgLatencyMs,
      p50LatencyMs: this.computePercentile(0.5),
      p95LatencyMs: this.computePercentile(0.95),
      protectedKeyCount: this.protectedKeys.size,
      isRegistered: this.registered,
      refCount: this.refCount,
      localZ0Z2Enabled: Boolean(this.localZ0Z2BasePath),
      cacheTtlMs: this.cacheTtlMs,
      oldestEntryAgeMs:
        oldestCachedAt === null ? null : Math.max(0, this.nowImpl() - oldestCachedAt),
    };
  }

  /**
   * 获取指定标准 XYZ 瓦片数据（供 MapLibre 协议回调与统一调度器共享同一缓存和去重队列）
   * 每次返回独立拷贝的 ArrayBuffer，防止 Worker transfer 导致缓存缓冲区失效
   */
  fetchTile(
    coord: TileCoord,
    callerSignal?: AbortSignal,
    options?: FetchInstantSatOptions
  ): Promise<ArrayBuffer> {
    const key = formatTileKey(coord);

    if (callerSignal?.aborted) {
      this.cancelledRequests += 1;
      return Promise.reject(createAbortError());
    }

    // 优先命中独立 Z0–Z2 保护集合（不参与 LRU 淘汰）
    const pinned = this.basePinCache.get(key);
    if (pinned && pinned.byteLength > 0) {
      this.cacheHits += 1;
      return Promise.resolve(pinned.slice(0));
    }

    const cached = this.getFreshCached(key);
    if (cached && cached.byteLength > 0) {
      this.cacheHits += 1;
      // 刷新 LRU 位置，保护当前视口高频瓦片不被过早淘汰
      this.cache.delete(key);
      this.cache.set(key, cached);
      return Promise.resolve(cached.slice(0));
    }

    this.cacheMisses += 1;

    let entry = this.inflight.get(key);
    if (entry && !entry.settled) {
      this.dedupedRequests += 1;
    } else {
      const maxRetries = options?.maxRetries ?? this.getDefaultMaxRetries(coord);
      entry = this.createInflightEntry(key, coord, maxRetries);
    }

    const activeEntry = entry;

    return new Promise<ArrayBuffer>((resolve, reject) => {
      const waiter: WaiterEntry = {
        resolve,
        reject,
        cleanupAbortListener: () => {},
      };

      if (callerSignal) {
        const onCallerAbort = () => {
          waiter.cleanupAbortListener();
          if (!activeEntry.waiters.delete(waiter)) {
            return;
          }
          this.cancelledRequests += 1;
          reject(createAbortError());

          // 关键隔离：仅当所有等待者均已取消且为 Z4+ 高层级细节瓦片时才中止底层 HTTP；
          // 对于 Z0–Z3 全球及大洲核心底图，允许完成入缓存以彻底杜绝黑块死循环
          if (activeEntry.waiters.size === 0 && coord.z >= 4) {
            if (this.inflight.get(key) === activeEntry) {
              this.inflight.delete(key);
            }
            this.cancelEntryResources(activeEntry);
          }
        };

        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
        waiter.cleanupAbortListener = () => {
          callerSignal.removeEventListener('abort', onCallerAbort);
        };
      }

      activeEntry.waiters.add(waiter);
    });
  }

  /**
   * 温和预热启动瓦片：Z0–Z2 全球 21 张低层级底图 + 封面/探索中心额外 Z3/Z4 核心瓦片
   */
  async warmStartupTiles(
    extraCoords: readonly TileCoord[] = [],
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal
  ): Promise<void> {
    if (signal?.aborted) {
      return;
    }

    const seen = new Set<string>();
    const allCoords: TileCoord[] = [];
    const enqueue = (coord: TileCoord) => {
      const key = formatTileKey(coord);
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      allCoords.push(coord);
    };

    for (let z = 0; z <= BASE_PIN_MAX_ZOOM; z += 1) {
      const n = 1 << z;
      for (let x = 0; x < n; x += 1) {
        for (let y = 0; y < n; y += 1) {
          enqueue({ z, x, y });
        }
      }
    }
    for (const coord of extraCoords) {
      enqueue(coord);
    }

    const total = allCoords.length;
    if (total === 0) {
      onProgress?.(0, 0);
      return;
    }

    let done = 0;
    const queue: TileCoord[] = [];
    for (const coord of allCoords) {
      if (this.hasCached(coord)) {
        done += 1;
      } else {
        queue.push(coord);
      }
    }
    onProgress?.(done, total);

    if (queue.length === 0) {
      return;
    }

    let cursor = 0;
    const concurrency = Math.min(6, queue.length);
    const workers = Array.from({ length: concurrency }, async () => {
      while (cursor < queue.length && !signal?.aborted) {
        const coord = queue[cursor];
        cursor += 1;
        try {
          await this.fetchTile(coord, signal);
        } catch {
          // 预热失败或取消静默忽略，绝不影响主渲染流
        } finally {
          done += 1;
          onProgress?.(done, total);
        }
      }
    });
    await Promise.all(workers);
  }

  /**
   * 温和预热全球 Z0–Z2 低层级底图（总计 1+4+16=21 张小瓦片，受控并发 6）
   */
  async warmGlobalLowZoomTiles(signal?: AbortSignal): Promise<void> {
    await this.warmStartupTiles([], undefined, signal);
  }

  private readonly handleProtocolRequest: AddProtocolAction = async (
    requestParameters: RequestParameters,
    abortController: AbortController
  ) => {
    const coord = parseInstantSatUrl(requestParameters.url);
    const data = await this.fetchTile(coord, abortController?.signal, {
      priority: 'urgent',
    });
    return { data };
  };

  private clearEntryTimers(entry: InflightEntry): void {
    if (entry.activeTimeoutId !== null) {
      clearTimeout(entry.activeTimeoutId);
      entry.activeTimeoutId = null;
    }
    if (entry.retryTimerId !== null) {
      clearTimeout(entry.retryTimerId);
      entry.retryTimerId = null;
    }
  }

  private cancelEntryResources(entry: InflightEntry, reason?: Error): void {
    if (entry.settled) return;
    const abortError = reason ?? createAbortError();
    entry.settled = true;
    this.clearEntryTimers(entry);
    const rejectActiveAttempt = entry.activeAttemptReject;
    entry.activeAttemptReject = null;
    entry.upstreamController.abort(abortError);
    entry.activeAttemptController?.abort(abortError);
    entry.activeAttemptController = null;
    // 主动终止当前 Promise.race，防止底层 fetch 忽略 AbortSignal 时内部 attempt 永久挂起
    rejectActiveAttempt?.(abortError);
  }

  private waitForRetryDelay(entry: InflightEntry, delayMs: number): Promise<void> {
    if (entry.upstreamController.signal.aborted || entry.settled) {
      return Promise.reject(createAbortError());
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        if (entry.retryTimerId !== null) {
          clearTimeout(entry.retryTimerId);
          entry.retryTimerId = null;
        }
        reject(createAbortError());
      };
      entry.upstreamController.signal.addEventListener('abort', onAbort, {
        once: true,
      });
      entry.retryTimerId = setTimeout(() => {
        entry.retryTimerId = null;
        entry.upstreamController.signal.removeEventListener('abort', onAbort);
        if (entry.upstreamController.signal.aborted || entry.settled) {
          reject(createAbortError());
          return;
        }
        resolve();
      }, delayMs);
    });
  }

  private createInflightEntry(
    key: string,
    coord: TileCoord,
    maxRetries: number
  ): InflightEntry {
    const upstreamController = new AbortController();
    const entry: InflightEntry = {
      upstreamController,
      activeAttemptController: null,
      activeAttemptReject: null,
      activeTimeoutId: null,
      retryTimerId: null,
      attemptSeq: 0,
      settled: false,
      waiters: new Set<WaiterEntry>(),
    };
    this.inflight.set(key, entry);
    const startedAt =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const timeoutMs = this.getDefaultTimeoutMs(coord);
    const delays = this.timeoutConfig.retryDelaysMs;

    const attemptLoad = async (attempt: number): Promise<ArrayBuffer> => {
      if (entry.settled || upstreamController.signal.aborted) {
        throw createAbortError();
      }

      entry.attemptSeq += 1;
      const myAttemptId = entry.attemptSeq;
      const attemptController = new AbortController();
      entry.activeAttemptController = attemptController;
      let attemptTimedOut = false;
      let attemptTerminated = false;

      let rejectControl: ((err: Error) => void) | null = null;
      const controlPromise = new Promise<never>((_, reject) => {
        rejectControl = reject;
      });

      const terminateAttempt = (err: Error) => {
        if (attemptTerminated || myAttemptId !== entry.attemptSeq) {
          return;
        }
        attemptTerminated = true;
        if (entry.activeAttemptReject === terminateAttempt) {
          entry.activeAttemptReject = null;
        }
        const rejectFn = rejectControl;
        rejectControl = null;
        rejectFn?.(err);
      };
      entry.activeAttemptReject = terminateAttempt;

      const onUpstreamAbort = () => {
        const abortErr = createAbortError();
        attemptController.abort(abortErr);
        terminateAttempt(abortErr);
      };
      upstreamController.signal.addEventListener('abort', onUpstreamAbort, {
        once: true,
      });

      const timeoutId = setTimeout(() => {
        if (entry.settled || myAttemptId !== entry.attemptSeq || attemptTerminated) {
          return;
        }
        attemptTimedOut = true;
        this.timedOutRequests += 1;
        const timeoutErr = createTimeoutError(
          `Satellite tile request timed out (${timeoutMs}ms) for ${key}`
        );
        attemptController.abort(timeoutErr);
        terminateAttempt(timeoutErr);
      }, timeoutMs);
      entry.activeTimeoutId = timeoutId;

      const cleanupAttempt = () => {
        if (entry.activeTimeoutId === timeoutId) {
          clearTimeout(timeoutId);
          entry.activeTimeoutId = null;
        }
        rejectControl = null;
        if (entry.activeAttemptReject === terminateAttempt) {
          entry.activeAttemptReject = null;
        }
        upstreamController.signal.removeEventListener('abort', onUpstreamAbort);
        if (entry.activeAttemptController === attemptController) {
          entry.activeAttemptController = null;
        }
      };

      try {
        const loadPromise = this.loadTileFromSource(
          coord,
          attemptController.signal,
          attempt
        );
        // 防止底层 fetch 忽略或延迟响应 AbortSignal，确保超时与取消均可立即打断 Promise.race
        loadPromise.catch(() => {});
        const buffer = await Promise.race([loadPromise, controlPromise]);
        cleanupAttempt();

        if (
          entry.settled ||
          myAttemptId !== entry.attemptSeq ||
          attemptTimedOut ||
          attemptTerminated ||
          this.inflight.get(key) !== entry
        ) {
          throw createAbortError('Stale tile attempt ignored');
        }
        if (upstreamController.signal.aborted) {
          throw createAbortError();
        }
        return buffer;
      } catch (err) {
        cleanupAttempt();

        if (
          entry.settled ||
          myAttemptId !== entry.attemptSeq ||
          this.inflight.get(key) !== entry
        ) {
          throw createAbortError('Stale tile attempt ignored');
        }
        if (upstreamController.signal.aborted) {
          throw createAbortError();
        }

        const effectiveErr = attemptTimedOut
          ? createTimeoutError(
              `Satellite tile request timed out (${timeoutMs}ms) for ${key}`
            )
          : err;

        const isNonRetryableHttp =
          effectiveErr instanceof HttpTileError && !effectiveErr.retryable;
        const isExplicitAbort = !attemptTimedOut && isAbortError(effectiveErr);

        if (isExplicitAbort || isNonRetryableHttp || attempt >= maxRetries) {
          throw effectiveErr;
        }

        this.retriedRequests += 1;
        const delayMs = delays[Math.min(attempt, delays.length - 1)] ?? 300;
        await this.waitForRetryDelay(entry, delayMs);
        return attemptLoad(attempt + 1);
      }
    };

    attemptLoad(0)
      .then((buffer) => {
        if (
          entry.settled ||
          this.inflight.get(key) !== entry ||
          upstreamController.signal.aborted
        ) {
          return;
        }
        entry.settled = true;
        entry.activeAttemptReject = null;
        this.clearEntryTimers(entry);
        this.inflight.delete(key);

        const endedAt =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        this.recordLatency(endedAt - startedAt);
        this.succeededRequests += 1;
        this.writeCache(key, buffer.slice(0), coord);

        const waiters = Array.from(entry.waiters);
        entry.waiters.clear();
        for (const waiter of waiters) {
          waiter.cleanupAbortListener();
          waiter.resolve(buffer.slice(0));
        }
      })
      .catch((error: unknown) => {
        if (entry.settled) {
          return;
        }
        entry.settled = true;
        this.clearEntryTimers(entry);
        if (this.inflight.get(key) === entry) {
          this.inflight.delete(key);
        }

        if (!upstreamController.signal.aborted) {
          this.failedRequests += 1;
        }

        const waiters = Array.from(entry.waiters);
        entry.waiters.clear();
        for (const waiter of waiters) {
          waiter.cleanupAbortListener();
          waiter.reject(error);
        }
      });

    return entry;
  }

  private async loadTileFromSource(
    coord: TileCoord,
    signal: AbortSignal,
    attempt = 0
  ): Promise<ArrayBuffer> {
    if (signal.aborted) {
      throw isTimeoutError(signal.reason) ? signal.reason : createAbortError();
    }

    // 若已启用经许可核实的 Z0–Z2 静态底图目录，优先按标准 XYZ 读取 {z}/{x}/{y}.webp
    if (coord.z <= BASE_PIN_MAX_ZOOM && this.localZ0Z2BasePath) {
      const localUrl = buildLocalZ0Z2Url(this.localZ0Z2BasePath, coord);
      try {
        const localRes = await this.fetchImpl(localUrl, { signal });
        if (localRes.ok) {
          const localBuffer = await localRes.arrayBuffer();
          if (localBuffer.byteLength > 0) {
            return localBuffer;
          }
        }
      } catch (error) {
        if (signal.aborted) {
          throw isTimeoutError(signal.reason) ? signal.reason : createAbortError();
        }
        // 本地静态瓦片读取失败时继续平滑回退到在线 Esri 瓦片
        void error;
      }

      if (signal.aborted) {
        throw isTimeoutError(signal.reason) ? signal.reason : createAbortError();
      }
    }

    // 远程卫星底图按规范将标准 XYZ 映射为 Esri ArcGIS REST {z}/{y}/{x}（重试自动切换备主机）
    const remoteUrl = buildEsriSatelliteUrl(coord, attempt);
    const response = await this.fetchImpl(remoteUrl, { signal });
    if (!response.ok) {
      throw new HttpTileError(response.status, formatTileKey(coord));
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) {
      throw new Error(`Empty satellite tile buffer for ${formatTileKey(coord)}`);
    }
    return buffer;
  }

  private writeCache(key: string, buffer: ArrayBuffer, coord: TileCoord): void {
    const byteLength = buffer.byteLength;
    if (byteLength <= 0) {
      return;
    }

    // 经验证的 Z0–Z2 基础瓦片只能进入独立保护集合：超限时保留旧有效数据且绝不回退到普通 LRU
    if (isBasePinCoord(coord)) {
      const existingLru = this.cache.get(key);
      if (existingLru) {
        this.totalBytes = Math.max(0, this.totalBytes - existingLru.byteLength);
        this.cache.delete(key);
      }

      const existingPin = this.basePinCache.get(key);
      const nextPinnedBytes =
        this.basePinBytes - (existingPin?.byteLength ?? 0) + byteLength;
      if (
        (existingPin || this.basePinCache.size < BASE_PIN_MAX_ENTRIES) &&
        nextPinnedBytes <= this.basePinMaxBytes
      ) {
        if (existingPin) {
          this.basePinBytes = Math.max(0, this.basePinBytes - existingPin.byteLength);
          this.basePinCache.delete(key);
        }
        this.basePinCache.set(key, buffer);
        this.basePinBytes += byteLength;
      }
      return;
    }

    if (byteLength > this.maxBytes) {
      return;
    }
    this.pruneExpiredCache();

    const existing = this.cache.get(key);
    if (existing) {
      this.totalBytes = Math.max(0, this.totalBytes - existing.byteLength);
      this.cache.delete(key);
    }

    this.cache.set(key, buffer);
    this.cacheTimestamps.set(key, this.nowImpl());
    this.totalBytes += byteLength;

    // 严格遵守条目数上限与总字节预算上限，淘汰时优先跳过当前视口受保护热瓦片
    while (this.cache.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      let victimKey: string | undefined;
      for (const candidateKey of this.cache.keys()) {
        if (!this.protectedKeys.has(candidateKey)) {
          victimKey = candidateKey;
          break;
        }
      }
      if (victimKey === undefined) {
        victimKey = this.cache.keys().next().value;
      }
      if (victimKey === undefined) {
        break;
      }
      const oldestBuffer = this.cache.get(victimKey);
      this.cache.delete(victimKey);
      this.cacheTimestamps.delete(victimKey);
      if (oldestBuffer) {
        this.totalBytes = Math.max(0, this.totalBytes - oldestBuffer.byteLength);
      }
      this.evictions += 1;
    }
  }

  private abortAllInflight(): void {
    const entries = Array.from(this.inflight.values());
    this.inflight.clear();
    const abortError = createAbortError('instant-sat protocol unregistered');

    for (const entry of entries) {
      this.cancelEntryResources(entry, abortError);
      const waiters = Array.from(entry.waiters);
      entry.waiters.clear();
      for (const waiter of waiters) {
        waiter.cleanupAbortListener();
        waiter.reject(abortError);
      }
    }
  }
}

/** 全局默认协议单例，供 MapController 与 tilePrewarm 共享 */
const defaultInstantSatManager = new InstantSatProtocolManager();

export function registerInstantSatProtocol(): boolean {
  return defaultInstantSatManager.register();
}

export function acquireInstantSatProtocol(): void {
  defaultInstantSatManager.acquire();
}

/**
 * 仅当设备内存提示足够、且不处于显式低内存设备时，才跨普通路由切换保留已完成瓦片。
 * 上限仍是既有 320 条 / 40 MiB + 10 分钟 TTL；未知 deviceMemory（如 Safari/Firefox）按常规设备处理。
 */
export function shouldRetainInstantSatSessionCache(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (
    typeof nav.deviceMemory === 'number' &&
    nav.deviceMemory > 0 &&
    nav.deviceMemory <= 2
  ) {
    return false;
  }
  return true;
}

export function releaseInstantSatProtocol(options?: ReleaseInstantSatOptions): void {
  defaultInstantSatManager.release(options);
}

export function unregisterInstantSatProtocol(): boolean {
  return defaultInstantSatManager.unregister();
}

export function isInstantSatProtocolRegistered(): boolean {
  return defaultInstantSatManager.isRegistered();
}

export function fetchInstantSatTile(
  coord: TileCoord,
  signal?: AbortSignal,
  options?: FetchInstantSatOptions
): Promise<ArrayBuffer> {
  return defaultInstantSatManager.fetchTile(coord, signal, options);
}

export function isInstantSatTileCached(coord: TileCoord): boolean {
  return defaultInstantSatManager.hasCached(coord);
}

export function hasInstantSatCachedTile(key: string): boolean {
  return defaultInstantSatManager.hasCachedTile(key);
}

export function setInstantSatProtectedKeys(keys: Iterable<string>): void {
  defaultInstantSatManager.setProtectedKeys(keys);
}

export function getInstantSatCacheStats(): InstantSatCacheStats {
  return defaultInstantSatManager.getStats();
}

export function setLocalZ0Z2BasePath(basePath: string | null): void {
  defaultInstantSatManager.setLocalZ0Z2BasePath(basePath);
}

export function warmInstantSatGlobalBaseTiles(
  signal?: AbortSignal
): Promise<void> {
  return defaultInstantSatManager.warmGlobalLowZoomTiles(signal);
}

export function warmInstantSatStartupTiles(
  extraCoords: readonly TileCoord[] = [],
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<void> {
  return defaultInstantSatManager.warmStartupTiles(extraCoords, onProgress, signal);
}

// Vite 开发期热替换清理：避免重复注册或残留旧协议处理函数与缓存
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    defaultInstantSatManager.unregister();
  });
}
