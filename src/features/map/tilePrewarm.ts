import {
  fetchInstantSatTile,
  formatTileKey,
  type TileCoord,
} from './instantSatProtocol';

/** Web Mercator 投影有效最大纬度（防止极点 Math.tan / Math.log 溢出） */
const MAX_MERCATOR_LAT = 85.05112878;
const DEG2RAD = Math.PI / 180;

/** 默认按需预热参数：围绕目标点预热 Z6–Z7（radius=1），每层最多 9 张，总计上限 18 张 */
export const DEFAULT_PREWARM_ZOOMS: readonly number[] = [6, 7];
export const DEFAULT_PREWARM_RADIUS = 1;
export const DEFAULT_PREWARM_MAX_TILES = 18;
export const DEFAULT_PREWARM_CONCURRENCY = 4;

export interface TilePrewarmOptions {
  /** 预热缩放级别列表（默认 [6, 7]） */
  zooms?: readonly number[];
  /** 每个缩放级别以中心瓦片向四周扩展的半径（默认 1，即 3×3） */
  radius?: number;
  /** 单次预热最大瓦片数硬上限（默认 18，避免产生大量无用请求） */
  maxTiles?: number;
  /** 允许预热的最小缩放级别（默认 3，跳过 Z0–Z2 低层级） */
  minZoom?: number;
  /** 允许预热的最大缩放级别（默认 18） */
  maxZoom?: number;
}

export interface TilePrewarmRunOptions extends TilePrewarmOptions {
  /** 是否在开启新预热任务时自动取消前一个尚未完成的任务（默认 true） */
  cancelPrevious?: boolean;
  /** 本次任务的并发请求上限（默认 4） */
  concurrency?: number;
}

export interface TilePrewarmSummary {
  requested: number;
  succeeded: number;
  failed: number;
  aborted: boolean;
}

export type TilePrewarmFetcher = (
  coord: TileCoord,
  signal: AbortSignal
) => Promise<ArrayBuffer>;

/**
 * 标准 XYZ（Slippy Map，y 自北向南）经纬度转瓦片坐标
 * 正确处理经度跨日期变更线环绕与极地纬度钳制
 */
export function lngLatToTile(lng: number, lat: number, zoom: number): TileCoord {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(zoom)) {
    throw new Error(`Invalid coordinate or zoom: lng=${lng}, lat=${lat}, zoom=${zoom}`);
  }

  const z = Math.max(0, Math.min(22, Math.floor(zoom)));
  const n = 2 ** z;

  // 经度环绕归一化到 [-180, 180)
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;
  const rawX = Math.floor(((wrappedLng + 180) / 360) * n);
  const x = ((rawX % n) + n) % n;

  // 纬度钳制在 Web Mercator 定义域内
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const latRad = clampedLat * DEG2RAD;
  const rawY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  const y = Math.max(0, Math.min(n - 1, rawY));

  return { z, x, y };
}

/**
 * 按中心优先顺序生成标准 XYZ 预热瓦片列表，自动去重、处理经度环绕并严格限制总数
 */
export function collectPrewarmTiles(
  lng: number,
  lat: number,
  options: TilePrewarmOptions = {}
): TileCoord[] {
  const zooms = options.zooms ?? DEFAULT_PREWARM_ZOOMS;
  const radius = Math.max(0, Math.min(3, Math.floor(options.radius ?? DEFAULT_PREWARM_RADIUS)));
  const maxTiles = Math.max(0, Math.floor(options.maxTiles ?? DEFAULT_PREWARM_MAX_TILES));
  const minZoom = Math.max(0, Math.floor(options.minZoom ?? 3));
  const maxZoom = Math.min(18, Math.floor(options.maxZoom ?? 18));

  if (maxTiles === 0 || zooms.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const result: TileCoord[] = [];

  for (const rawZoom of zooms) {
    const z = Math.floor(rawZoom);
    if (!Number.isFinite(z) || z < minZoom || z > maxZoom) {
      continue;
    }

    const center = lngLatToTile(lng, lat, z);
    const n = 2 ** z;

    // 构造偏移列表并按距离中心由近到远排序，优先预热中心瓦片
    const offsets: Array<{ dx: number; dy: number; distSq: number }> = [];
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        offsets.push({ dx, dy, distSq: dx * dx + dy * dy });
      }
    }
    offsets.sort((a, b) => a.distSq - b.distSq);

    for (const { dx, dy } of offsets) {
      if (result.length >= maxTiles) {
        return result;
      }

      const tx = (((center.x + dx) % n) + n) % n;
      const ty = center.y + dy;
      if (ty < 0 || ty >= n) {
        continue;
      }

      const coord: TileCoord = { z, x: tx, y: ty };
      const key = formatTileKey(coord);
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      result.push(coord);
    }
  }

  return result;
}

/**
 * 计算封面地球首屏可见圆盘及边缘附近的优先瓦片（按距离中心由近到远排序）
 * - 先保证低一级回退影像（Z2 封面周边），再准备当前封面核心视角（Z3 / Z4）
 * - 严格去重并控制硬上限，避免封面阶段发出大量无用请求
 */
export function collectCoverVisibleTiles(
  centerLng: number,
  centerLat: number,
  isMobile: boolean
): {
  fallbackZ2: TileCoord[];
  coreZ3: TileCoord[];
  detailZ4: TileCoord[];
} {
  const fallbackZ2 = collectPrewarmTiles(centerLng, centerLat, {
    zooms: [2],
    radius: isMobile ? 1 : 2,
    minZoom: 0,
    maxTiles: isMobile ? 9 : 16,
  });
  const coreZ3 = collectPrewarmTiles(centerLng, centerLat, {
    zooms: [3],
    radius: isMobile ? 1 : 2,
    minZoom: 0,
    maxTiles: isMobile ? 9 : 16,
  });
  const detailZ4 = collectPrewarmTiles(centerLng, centerLat, {
    zooms: [4],
    radius: 1,
    minZoom: 0,
    maxTiles: isMobile ? 4 : 6,
  });
  return { fallbackZ2, coreZ3, detailZ4 };
}

/**
 * 全球低级别兜底瓦片（经过数量与体积预算核算：Z0=1、Z1=4、Z2=16，总计 21 张 ~350KB）
 */
export function collectGlobalLowZoomTiles(maxZoom: 1 | 2 = 2): TileCoord[] {
  const coords: TileCoord[] = [];
  for (let z = 0; z <= maxZoom; z += 1) {
    const n = 1 << z;
    for (let x = 0; x < n; x += 1) {
      for (let y = 0; y < n; y += 1) {
        coords.push({ z, x, y });
      }
    }
  }
  return coords;
}

/**
 * 按用户实际拖动方向动态预测即将进入视野的下一批瓦片
 */
export function collectDirectionalLookaheadTiles(
  currentLng: number,
  currentLat: number,
  deltaLng: number,
  deltaLat: number,
  zoom: number,
  maxTiles = 8
): TileCoord[] {
  const clampedZ = Math.max(2, Math.min(8, Math.round(zoom)));
  const stepScale = Math.max(0.6, Math.min(2.2, Math.hypot(deltaLng, deltaLat) * 0.08));
  const predLng = currentLng + Math.sign(deltaLng || 1) * Math.min(28, Math.max(6, Math.abs(deltaLng) * stepScale));
  const predLat = Math.max(
    -75,
    Math.min(75, currentLat + deltaLat * 0.55)
  );
  return collectPrewarmTiles(predLng, predLat, {
    zooms: [clampedZ],
    radius: 1,
    minZoom: 0,
    maxTiles,
  });
}

/**
 * 按需瓦片预热控制器
 * - 绝不在初始化时全量预热，仅在真实交互触发时调用 prewarmAt()
 * - 内置并发上限、单次瓦片数硬上限与 AbortController 取消能力
 * - 复用 instantSatProtocol 缓存与等待者隔离通道，取消预热不会误伤主地图渲染请求
 */
export class TilePrewarmController {
  private readonly tileFetcher: TilePrewarmFetcher;
  private readonly defaultConcurrency: number;
  private readonly defaultMaxTiles: number;
  private activeController: AbortController | null = null;
  private destroyed = false;

  constructor(options?: {
    tileFetcher?: TilePrewarmFetcher;
    concurrency?: number;
    maxTiles?: number;
  }) {
    this.tileFetcher = options?.tileFetcher ?? fetchInstantSatTile;
    this.defaultConcurrency = Math.max(
      1,
      Math.floor(options?.concurrency ?? DEFAULT_PREWARM_CONCURRENCY)
    );
    this.defaultMaxTiles = Math.max(
      1,
      Math.floor(options?.maxTiles ?? DEFAULT_PREWARM_MAX_TILES)
    );
  }

  /** 是否存在正在进行中的按需预热任务 */
  isPrewarming(): boolean {
    return this.activeController !== null && !this.activeController.signal.aborted;
  }

  /** 取消当前尚未完成的无效预热任务 */
  cancel(): void {
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
  }

  /** 按需预热指定经纬度周边的卫星瓦片 */
  async prewarmAt(
    lng: number,
    lat: number,
    options: TilePrewarmRunOptions = {}
  ): Promise<TilePrewarmSummary> {
    if (this.destroyed) {
      return { requested: 0, succeeded: 0, failed: 0, aborted: true };
    }

    const cancelPrevious = options.cancelPrevious ?? true;
    if (cancelPrevious) {
      this.cancel();
    }

    const tiles = collectPrewarmTiles(lng, lat, {
      ...options,
      maxTiles: options.maxTiles ?? this.defaultMaxTiles,
    });

    if (tiles.length === 0) {
      return { requested: 0, succeeded: 0, failed: 0, aborted: false };
    }

    const controller = new AbortController();
    this.activeController = controller;
    const { signal } = controller;

    const concurrency = Math.max(
      1,
      Math.min(tiles.length, Math.floor(options.concurrency ?? this.defaultConcurrency))
    );

    let nextIndex = 0;
    let requested = 0;
    let succeeded = 0;
    let failed = 0;

    const worker = async (): Promise<void> => {
      while (!signal.aborted) {
        const currentIndex = nextIndex;
        if (currentIndex >= tiles.length) {
          return;
        }
        nextIndex += 1;

        const coord = tiles[currentIndex];
        requested += 1;
        try {
          await this.tileFetcher(coord, signal);
          succeeded += 1;
        } catch {
          if (!signal.aborted) {
            failed += 1;
          }
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
    } finally {
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }

    return {
      requested,
      succeeded,
      failed,
      aborted: signal.aborted,
    };
  }

  /** 随地图控制器销毁释放，立即中止全部预热请求 */
  destroy(): void {
    this.destroyed = true;
    this.cancel();
  }
}
