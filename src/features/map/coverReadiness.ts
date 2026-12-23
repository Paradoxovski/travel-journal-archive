import type { CoverReadinessTerminalReason } from '../../types/map';

export interface SatTileCoord {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

// ============================================================================
// 1. Constants & Shared Types
// ============================================================================

export type DemandSessionId = `ds_${number}`;
export type ResourceKey = string;
export type DemandOwner = 'cover' | 'exploration' | 'background';

export type ClaimPhase = 'pending' | 'confirmed' | 'rolled-back' | 'released';

export interface ClaimToken {
  readonly sessionId: DemandSessionId;
  readonly resourceKey: ResourceKey;
  phase: ClaimPhase;
}

export interface ClaimResult {
  readonly token: ClaimToken;
  readonly created: boolean;
}

export interface CanonicalTileId {
  readonly z: number;
  readonly x: number;
  readonly y: number;
  readonly wrap: number;
}

export type TrackedTileStatus =
  | 'loading'
  | 'loaded'
  | 'aborted'
  | 'errored'
  | 'ambiguous-attempt'
  | 'unknown';

export type CoverReadinessState =
  | 'IDLE'
  | 'PRELOADING'
  | 'READY'
  | 'TIMEOUT_FALLBACK'
  | 'DISPOSED';

export interface SpatialCoverageResult {
  readonly validInput: boolean;
  readonly invalidReason?: string;
  readonly targetUnits: bigint;
  readonly coveredUnits: bigint;
  readonly coverageRatio: number;
  readonly meets85Percent: boolean;
  readonly relevantLoadedTileCount: number;  readonly uniqueTargetCount: number;
  readonly exactCoveredTargetCount: number;
  readonly descendantCoveredTargetCount: number;
  readonly coveredTargetCount: number;
}

export interface ReadinessConditionReport {
  readonly c1ActivePreloading: boolean;
  readonly c2StyleLoaded: boolean;
  readonly c3NoUnresolvedSourceErrors: boolean;
  readonly c4HasCoreTargets: boolean;
  readonly c5SatelliteSourcePresent: boolean;
  readonly c6L1BasePinPass: boolean;
  readonly c7CountCoverage75Pass: boolean;
  readonly c8SpatialCoverage85Pass: boolean;
  readonly c9HasRelevantSourceTile: boolean;
}

export interface CoverReadinessSnapshot {
  readonly state: CoverReadinessState;
  readonly generation: number;
  readonly terminalReason: CoverReadinessTerminalReason | null;
  readonly coreTargetCount: number;
  readonly strictValidTileCount: number;
  readonly preloadedCoreTileCount: number;
  readonly exactCoveredCoreCount: number;
  readonly descendantCoveredCoreCount: number;
  readonly strictCoveredCoreCount: number;
  readonly countCoverageRatio: number;
  readonly spatialCoverageRatio: number;
  readonly spatialValidInput: boolean;
  readonly unresolvedSourceErrorCount: number;
  readonly ambiguousAttemptCount: number;
  readonly l1BasePinCachedCount: number;
  readonly conditions: ReadinessConditionReport;
}

export const MAX_SPATIAL_ZOOM = 24;
export const MAX_SPATIAL_TARGET_TILES = 128;
export const MAX_SPATIAL_LOADED_TILES = 512;
export const MAX_WRAP_ABS = 1_000_000;

export const L1_BASE_PIN_TILES: readonly SatTileCoord[] = Object.freeze([
  { z: 0, x: 0, y: 0 },
  { z: 1, x: 0, y: 0 },
  { z: 1, x: 1, y: 0 },
  { z: 1, x: 0, y: 1 },
  { z: 1, x: 1, y: 1 },
]);

export function formatCanonicalTileKey(tile: CanonicalTileId): ResourceKey {
  return `${tile.wrap}/${tile.z}/${tile.x}/${tile.y}`;
}

export function formatCoordKey(coord: SatTileCoord): ResourceKey {
  return `${coord.z}/${coord.x}/${coord.y}`;
}

// ============================================================================
// 2. TaskDemandRegistry (Demand Ownership + ClaimResult Rollback Safety)
// ============================================================================

interface SessionRecord {
  readonly id: DemandSessionId;
  readonly owner: DemandOwner;
  readonly label?: string;
  readonly tokens: Map<ResourceKey, ClaimToken>;
  closed: boolean;
}

export class TaskDemandRegistry {
  private nextSessionSeq = 0;
  private readonly sessions = new Map<DemandSessionId, SessionRecord>();
  private readonly byResource = new Map<ResourceKey, Map<DemandSessionId, ClaimToken>>();

  createSession(owner: DemandOwner, label?: string): DemandSessionId {
    this.nextSessionSeq += 1;
    const id: DemandSessionId = `ds_${this.nextSessionSeq}`;
    this.sessions.set(id, {
      id,
      owner,
      label,
      tokens: new Map(),
      closed: false,
    });
    return id;
  }

  claim(sessionId: DemandSessionId, resourceKey: ResourceKey): ClaimResult {
    const session = this.sessions.get(sessionId);
    if (!session || session.closed) {
      throw new Error(`Demand session ${sessionId} does not exist or is closed`);
    }

    const existing = session.tokens.get(resourceKey);
    if (existing) {
      return { token: existing, created: false };
    }

    const token: ClaimToken = {
      sessionId,
      resourceKey,
      phase: 'pending',
    };
    session.tokens.set(resourceKey, token);

    let resourceMap = this.byResource.get(resourceKey);
    if (!resourceMap) {
      resourceMap = new Map();
      this.byResource.set(resourceKey, resourceMap);
    }
    resourceMap.set(sessionId, token);

    return { token, created: true };
  }

  confirmClaim(result: ClaimResult): boolean {
    if (!result.created || result.token.phase !== 'pending') {
      return false;
    }
    const session = this.sessions.get(result.token.sessionId);
    if (!session || session.closed) {
      return false;
    }
    const live = session.tokens.get(result.token.resourceKey);
    if (live !== result.token) {
      return false;
    }
    result.token.phase = 'confirmed';
    return true;
  }

  rollbackClaim(result: ClaimResult): boolean {
    if (!result.created || result.token.phase !== 'pending') {
      return false;
    }
    const session = this.sessions.get(result.token.sessionId);
    const live = session?.tokens.get(result.token.resourceKey);
    if (!session || live !== result.token) {
      return false;
    }
    result.token.phase = 'rolled-back';
    session.tokens.delete(result.token.resourceKey);

    const resourceMap = this.byResource.get(result.token.resourceKey);
    if (resourceMap && resourceMap.get(result.token.sessionId) === result.token) {
      resourceMap.delete(result.token.sessionId);
      if (resourceMap.size === 0) {
        this.byResource.delete(result.token.resourceKey);
      }
    }
    return true;
  }

  releaseKey(sessionId: DemandSessionId, resourceKey: ResourceKey): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const token = session.tokens.get(resourceKey);
    if (!token) return false;

    token.phase = 'released';
    session.tokens.delete(resourceKey);

    const resourceMap = this.byResource.get(resourceKey);
    if (resourceMap) {
      resourceMap.delete(sessionId);
      if (resourceMap.size === 0) {
        this.byResource.delete(resourceKey);
        return true;
      }
    }
    return false;
  }

  releaseSession(sessionId: DemandSessionId): Set<ResourceKey> {
    const orphanKeys = new Set<ResourceKey>();
    const session = this.sessions.get(sessionId);
    if (!session || session.closed) {
      return orphanKeys;
    }

    session.closed = true;
    for (const [resourceKey, token] of session.tokens) {
      token.phase = 'released';
      const resourceMap = this.byResource.get(resourceKey);
      if (resourceMap) {
        resourceMap.delete(sessionId);
        if (resourceMap.size === 0) {
          this.byResource.delete(resourceKey);
          orphanKeys.add(resourceKey);
        }
      }
    }
    session.tokens.clear();
    this.sessions.delete(sessionId);
    return orphanKeys;
  }

  hasActiveDemand(resourceKey: ResourceKey): boolean {
    const resourceMap = this.byResource.get(resourceKey);
    return Boolean(resourceMap && resourceMap.size > 0);
  }

  getDemandCount(resourceKey: ResourceKey): number {
    return this.byResource.get(resourceKey)?.size ?? 0;
  }

  getSessionKeys(sessionId: DemandSessionId): ReadonlySet<ResourceKey> {
    const session = this.sessions.get(sessionId);
    if (!session) return new Set();
    return new Set(session.tokens.keys());
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  clear(): void {
    for (const session of this.sessions.values()) {
      session.closed = true;
      for (const token of session.tokens.values()) {
        token.phase = 'released';
      }
      session.tokens.clear();
    }
    this.sessions.clear();
    this.byResource.clear();
  }
}

export interface BackgroundHandoffResult {
  readonly backgroundSessionId: DemandSessionId;
  readonly transferredKeys: Set<ResourceKey>;
  readonly alreadyClaimedKeys: Set<ResourceKey>;
  readonly failedKeys: Set<ResourceKey>;
  readonly orphanKeys: Set<ResourceKey>;
}

/**
 * 终态“先接管、后释放”后台交接协议：
 * 1. 复用或创建唯一后台会话；
 * 2. 对仍有价值且未完成的资源逐一 claim -> enqueue -> confirm（单键异常时严格 rollback 且不阻断其余键）；
 * 3. 已由后台会话持有的键不重复入队；
 * 4. 全部接管确认后才释放旧封面会话，返回真正无人持有的孤儿键集合。
 */
export function handoffSessionResourcesToBackground(
  registry: TaskDemandRegistry,
  oldSessionId: DemandSessionId | null,
  existingBackgroundSessionId: DemandSessionId | null,
  valuableKeys: readonly ResourceKey[],
  enqueueForBackground: (key: ResourceKey, bgSessionId: DemandSessionId) => void,
  isAlreadyEnqueuedOrDone?: (key: ResourceKey) => boolean,
): BackgroundHandoffResult {
  const backgroundSessionId =
    existingBackgroundSessionId ?? registry.createSession('background', 'bg-global');
  const transferredKeys = new Set<ResourceKey>();
  const alreadyClaimedKeys = new Set<ResourceKey>();
  const failedKeys = new Set<ResourceKey>();

  const seen = new Set<ResourceKey>();
  for (const key of valuableKeys) {
    if (!key || seen.has(key)) continue;
    seen.add(key);

    let claimResult: ClaimResult;
    try {
      claimResult = registry.claim(backgroundSessionId, key);
    } catch {
      failedKeys.add(key);
      continue;
    }

    if (!claimResult.created) {
      alreadyClaimedKeys.add(key);
      continue;
    }

    try {
      if (!isAlreadyEnqueuedOrDone?.(key)) {
        enqueueForBackground(key, backgroundSessionId);
      }
      registry.confirmClaim(claimResult);
      transferredKeys.add(key);
    } catch {
      registry.rollbackClaim(claimResult);
      failedKeys.add(key);
    }
  }

  const orphanKeys = oldSessionId ? registry.releaseSession(oldSessionId) : new Set<ResourceKey>();
  return {
    backgroundSessionId,
    transferredKeys,
    alreadyClaimedKeys,
    failedKeys,
    orphanKeys,
  };
}

// ============================================================================
// 3. AttemptEpochTracker (Per-Key Execution Identity)
// ============================================================================

export class AttemptEpochTracker {
  private readonly latestEpochByKey = new Map<ResourceKey, number>();
  private readonly activeEpochByKey = new Map<ResourceKey, number>();

  beginAttempt(key: ResourceKey): number {
    const next = (this.latestEpochByKey.get(key) ?? 0) + 1;
    this.latestEpochByKey.set(key, next);
    this.activeEpochByKey.set(key, next);
    return next;
  }

  isCurrentAttempt(key: ResourceKey, epoch: number): boolean {
    return this.activeEpochByKey.get(key) === epoch;
  }

  clearIfCurrent(key: ResourceKey, epoch: number): boolean {
    if (this.activeEpochByKey.get(key) !== epoch) {
      return false;
    }
    this.activeEpochByKey.delete(key);
    return true;
  }

  getActiveEpoch(key: ResourceKey): number | undefined {
    return this.activeEpochByKey.get(key);
  }

  reset(): void {
    this.latestEpochByKey.clear();
    this.activeEpochByKey.clear();
  }
}

// ============================================================================
// 4. Exact BigInt 2D Sweep-Line Web Mercator Spatial Coverage
// ============================================================================

interface BigRect {
  readonly x0: bigint;
  readonly x1: bigint;
  readonly y0: bigint;
  readonly y1: bigint;
}

function isValidTileId(tile: CanonicalTileId): string | null {
  if (!tile || typeof tile !== 'object') return 'tile-not-object';
  if (!Number.isSafeInteger(tile.z) || tile.z < 0 || tile.z > MAX_SPATIAL_ZOOM) {
    return `invalid-z:${String(tile.z)}`;
  }
  if (!Number.isSafeInteger(tile.wrap) || Math.abs(tile.wrap) > MAX_WRAP_ABS) {
    return `invalid-wrap:${String(tile.wrap)}`;
  }
  const dim = 1 << tile.z;
  if (!Number.isSafeInteger(tile.x) || tile.x < 0 || tile.x >= dim) {
    return `invalid-x:${String(tile.x)}@z${tile.z}`;
  }
  if (!Number.isSafeInteger(tile.y) || tile.y < 0 || tile.y >= dim) {
    return `invalid-y:${String(tile.y)}@z${tile.z}`;
  }
  return null;
}

function tileToBigRect(tile: CanonicalTileId, maxZ: number): BigRect {
  const shift = BigInt(maxZ - tile.z);
  const x0 = BigInt(tile.x) << shift;
  const x1 = BigInt(tile.x + 1) << shift;
  const y0 = BigInt(tile.y) << shift;
  const y1 = BigInt(tile.y + 1) << shift;
  return { x0, x1, y0, y1 };
}

function intersectRects(a: BigRect, b: BigRect): BigRect | null {
  const x0 = a.x0 > b.x0 ? a.x0 : b.x0;
  const x1 = a.x1 < b.x1 ? a.x1 : b.x1;
  if (x0 >= x1) return null;
  const y0 = a.y0 > b.y0 ? a.y0 : b.y0;
  const y1 = a.y1 < b.y1 ? a.y1 : b.y1;
  if (y0 >= y1) return null;
  return { x0, x1, y0, y1 };
}

function unionAreaBigInt(rects: readonly BigRect[]): bigint {
  if (rects.length === 0) return 0n;
  if (rects.length === 1) {
    const r = rects[0];
    return (r.x1 - r.x0) * (r.y1 - r.y0);
  }

  const xSet = new Set<bigint>();
  for (const r of rects) {
    xSet.add(r.x0);
    xSet.add(r.x1);
  }
  const xs = Array.from(xSet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  let totalArea = 0n;
  for (let i = 0; i < xs.length - 1; i += 1) {
    const sx0 = xs[i];
    const sx1 = xs[i + 1];
    const width = sx1 - sx0;
    if (width <= 0n) continue;

    const yIntervals: Array<[bigint, bigint]> = [];
    for (const r of rects) {
      if (r.x0 <= sx0 && r.x1 >= sx1) {
        yIntervals.push([r.y0, r.y1]);
      }
    }
    if (yIntervals.length === 0) continue;

    yIntervals.sort((a, b) => {
      if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
      return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
    });

    let mergedHeight = 0n;
    let curStart = yIntervals[0][0];
    let curEnd = yIntervals[0][1];
    for (let j = 1; j < yIntervals.length; j += 1) {
      const [ns, ne] = yIntervals[j];
      if (ns <= curEnd) {
        if (ne > curEnd) curEnd = ne;
      } else {
        mergedHeight += curEnd - curStart;
        curStart = ns;
        curEnd = ne;
      }
    }
    mergedHeight += curEnd - curStart;
    totalArea += width * mergedHeight;
  }

  return totalArea;
}

function makeInvalidSpatialResult(invalidReason: string): SpatialCoverageResult {
  return {
    validInput: false,
    invalidReason,
    targetUnits: 0n,
    coveredUnits: 0n,
    coverageRatio: 0,
    meets85Percent: false,
    relevantLoadedTileCount: 0,
    uniqueTargetCount: 0,
    exactCoveredTargetCount: 0,
    descendantCoveredTargetCount: 0,
    coveredTargetCount: 0,
  };
}

/**
 * 判断在同 wrap 下，已加载瓦片 l（l.z >= t.z）是否落入目标瓦片 t 的空间范围内（精确或后代）。
 * 使用 BigInt 位移避免 z=24 时的 32 位整数字溢出。
 */
function isSameOrDescendantOf(loaded: CanonicalTileId, target: CanonicalTileId): boolean {
  if (loaded.wrap !== target.wrap || loaded.z < target.z) return false;
  const dz = BigInt(loaded.z - target.z);
  return (BigInt(loaded.x) >> dz) === BigInt(target.x) && (BigInt(loaded.y) >> dz) === BigInt(target.y);
}

export function computeCoreExactSpatialCoverage(
  coreTargets: readonly CanonicalTileId[],
  strictValidTiles: readonly CanonicalTileId[],
): SpatialCoverageResult {
  if (!Array.isArray(coreTargets) || coreTargets.length === 0) {
    return makeInvalidSpatialResult('empty-core-targets');
  }
  if (coreTargets.length > MAX_SPATIAL_TARGET_TILES) {
    return makeInvalidSpatialResult(`too-many-targets:${coreTargets.length}`);
  }
  if (!Array.isArray(strictValidTiles)) {
    return makeInvalidSpatialResult('loaded-not-array');
  }

  // 1. 校验并按 wrap 分桶去重 coreTargets（防止同一目标重复计数）
  const targetsByWrap = new Map<number, CanonicalTileId[]>();
  const seenTargetKeys = new Set<ResourceKey>();
  let uniqueTargetCount = 0;
  for (const t of coreTargets) {
    const err = isValidTileId(t);
    if (err) {
      return makeInvalidSpatialResult(`target-${err}`);
    }
    const key = formatCanonicalTileKey(t);
    if (seenTargetKeys.has(key)) continue;
    seenTargetKeys.add(key);
    uniqueTargetCount += 1;
    let bucket = targetsByWrap.get(t.wrap);
    if (!bucket) {
      bucket = [];
      targetsByWrap.set(t.wrap, bucket);
    }
    bucket.push(t);
  }

  // 2. 先校验 strictValidTiles 合法性，再做空间相关性预过滤（同 wrap、l.z >= t.z、与至少一个目标相交）
  const relevantLoadedByWrap = new Map<number, CanonicalTileId[]>();
  const relevantLoadedKeySet = new Set<ResourceKey>();
  let relevantLoadedTileCount = 0;
  for (const l of strictValidTiles) {
    const err = isValidTileId(l);
    if (err) {
      return makeInvalidSpatialResult(`loaded-${err}`);
    }
    const wrapTargets = targetsByWrap.get(l.wrap);
    if (!wrapTargets || wrapTargets.length === 0) continue;
    let overlapsAnyTarget = false;
    for (const t of wrapTargets) {
      if (isSameOrDescendantOf(l, t)) {
        overlapsAnyTarget = true;
        break;
      }
    }
    if (!overlapsAnyTarget) continue;

    const lKey = formatCanonicalTileKey(l);
    if (relevantLoadedKeySet.has(lKey)) continue;
    relevantLoadedKeySet.add(lKey);
    relevantLoadedTileCount += 1;
    let bucket = relevantLoadedByWrap.get(l.wrap);
    if (!bucket) {
      bucket = [];
      relevantLoadedByWrap.set(l.wrap, bucket);
    }
    bucket.push(l);
  }

  // 3. 对空间相关性预过滤后的候选集执行 512 张上限保护（Fail-Closed）
  if (relevantLoadedTileCount > MAX_SPATIAL_LOADED_TILES) {
    return makeInvalidSpatialResult(`too-many-loaded:${relevantLoadedTileCount}`);
  }

  let globalMaxZ = 0;
  for (const list of targetsByWrap.values()) {
    for (const t of list) {
      if (t.z > globalMaxZ) globalMaxZ = t.z;
    }
  }
  for (const list of relevantLoadedByWrap.values()) {
    for (const l of list) {
      if (l.z > globalMaxZ) globalMaxZ = l.z;
    }
  }

  let totalTargetUnits = 0n;
  let totalCoveredUnits = 0n;
  let exactCoveredTargetCount = 0;
  let descendantCoveredTargetCount = 0;

  for (const [wrap, wrapTargets] of targetsByWrap) {
    const targetRects: Array<{ tile: CanonicalTileId; key: ResourceKey; rect: BigRect }> = [];
    for (const t of wrapTargets) {
      targetRects.push({
        tile: t,
        key: formatCanonicalTileKey(t),
        rect: tileToBigRect(t, globalMaxZ),
      });
    }

    totalTargetUnits += unionAreaBigInt(targetRects.map((entry) => entry.rect));

    const wrapLoaded = relevantLoadedByWrap.get(wrap);
    if (!wrapLoaded || wrapLoaded.length === 0) continue;

    const loadedRects: Array<{ tile: CanonicalTileId; rect: BigRect }> = wrapLoaded.map((l) => ({
      tile: l,
      rect: tileToBigRect(l, globalMaxZ),
    }));

    const coveredIntersections: BigRect[] = [];
    for (const targetEntry of targetRects) {
      const isExact = relevantLoadedKeySet.has(targetEntry.key);
      if (isExact) {
        exactCoveredTargetCount += 1;
      }

      const descendantRects: BigRect[] = [];
      for (const loadedEntry of loadedRects) {
        if (loadedEntry.tile.z < targetEntry.tile.z) continue;
        const inter = intersectRects(targetEntry.rect, loadedEntry.rect);
        if (inter) {
          coveredIntersections.push(inter);
          if (!isExact && loadedEntry.tile.z > targetEntry.tile.z) {
            descendantRects.push(inter);
          }
        }
      }

      // C7 后代完整覆盖判定：复用同一 BigInt 并集面积引擎，仅当后代并集面积 === 目标面积时计为已覆盖
      if (!isExact && descendantRects.length > 0) {
        const targetArea =
          (targetEntry.rect.x1 - targetEntry.rect.x0) *
          (targetEntry.rect.y1 - targetEntry.rect.y0);
        if (unionAreaBigInt(descendantRects) === targetArea) {
          descendantCoveredTargetCount += 1;
        }
      }
    }

    totalCoveredUnits += unionAreaBigInt(coveredIntersections);
  }

  const meets85Percent =
    totalTargetUnits > 0n && totalCoveredUnits * 100n >= totalTargetUnits * 85n;
  const coverageRatio =
    totalTargetUnits > 0n
      ? Number((totalCoveredUnits * 10_000n) / totalTargetUnits) / 10_000
      : 0;
  const coveredTargetCount = exactCoveredTargetCount + descendantCoveredTargetCount;

  return {
    validInput: true,
    targetUnits: totalTargetUnits,
    coveredUnits: totalCoveredUnits,
    coverageRatio,
    meets85Percent,
    relevantLoadedTileCount,
    uniqueTargetCount,
    exactCoveredTargetCount,
    descendantCoveredTargetCount,
    coveredTargetCount,
  };
}

// ============================================================================
// 5. SourceTileTracker & CoverReadinessCoordinator (Scheme C)
// ============================================================================

export interface MapLibreTileLike {
  tileID?: {
    canonical?: { z?: number; x?: number; y?: number };
    wrap?: number;
  };
  state?: string;
}

export interface SourceDataEventLike {
  sourceId?: string;
  tile?: MapLibreTileLike | null;
  isSourceLoaded?: boolean;
  sourceDataType?: string;
}

export interface SourceErrorEventLike {
  sourceId?: string;
  tile?: MapLibreTileLike | null;
  error?: unknown;
}

export function extractCanonicalTileId(
  tile: MapLibreTileLike | null | undefined,
): CanonicalTileId | null {
  const canonical = tile?.tileID?.canonical;
  if (!canonical) return null;
  const z = canonical.z;
  const x = canonical.x;
  const y = canonical.y;
  const wrap = tile?.tileID?.wrap ?? 0;
  const candidate: CanonicalTileId = {
    z: typeof z === 'number' ? z : Number.NaN,
    x: typeof x === 'number' ? x : Number.NaN,
    y: typeof y === 'number' ? y : Number.NaN,
    wrap: typeof wrap === 'number' ? wrap : Number.NaN,
  };
  if (isValidTileId(candidate) !== null) return null;
  return candidate;
}

export interface CoverReadinessCoordinatorOptions {
  readonly satelliteSourceId: string;
  readonly isBasePinTileCached: (coord: SatTileCoord) => boolean;
  readonly isPreloadedTileCached?: (coord: SatTileCoord) => boolean;
  readonly onTerminal?: (
    reason: CoverReadinessTerminalReason,
    snapshot: CoverReadinessSnapshot,
  ) => void;
}

interface TrackedTileRecord {
  readonly id: CanonicalTileId;
  status: TrackedTileStatus;
  tileRef: object | null;
}

export class CoverReadinessCoordinator {
  private readonly satelliteSourceId: string;
  private readonly isBasePinTileCached: (coord: SatTileCoord) => boolean;
  private readonly isPreloadedTileCached?: (coord: SatTileCoord) => boolean;
  private readonly onTerminal?: (
    reason: CoverReadinessTerminalReason,
    snapshot: CoverReadinessSnapshot,
  ) => void;

  private state: CoverReadinessState = 'IDLE';
  private generation = 0;
  private terminalReason: CoverReadinessTerminalReason | null = null;

  private styleLoaded = false;
  private satelliteSourcePresent = false;
  private coreTargets: CanonicalTileId[] = [];

  private readonly supersededTileRefs = new WeakSet<object>();
  private readonly tileRefLoadCount = new WeakMap<object, number>();
  private readonly ambiguousTileRefs = new WeakSet<object>();
  private readonly activeTileRefs = new Set<object>();
  private readonly trackedTiles = new Map<ResourceKey, TrackedTileRecord>();

  private unresolvedSourceErrorCount = 0;
  private ambiguousAttemptCount = 0;

  constructor(options: CoverReadinessCoordinatorOptions) {
    this.satelliteSourceId = options.satelliteSourceId;
    this.isBasePinTileCached = options.isBasePinTileCached;
    this.isPreloadedTileCached = options.isPreloadedTileCached;
    this.onTerminal = options.onTerminal;
  }

  getState(): CoverReadinessState {
    return this.state;
  }

  getGeneration(): number {
    return this.generation;
  }

  getTerminalReason(): CoverReadinessTerminalReason | null {
    return this.terminalReason;
  }

  startPreloading(coreTargets: readonly CanonicalTileId[]): number {
    if (this.state !== 'IDLE') {
      return this.generation;
    }
    this.state = 'PRELOADING';
    this.generation += 1;
    this.coreTargets = coreTargets.slice();
    this.resetGenerationTracking();
    this.evaluateReadiness();
    return this.generation;
  }

  rebuildGenerationForViewportChange(newCoreTargets: readonly CanonicalTileId[]): number {
    if (this.state !== 'PRELOADING') {
      return this.generation;
    }

    // resize 和 moveend 可能重复报告相同目标，保留当前代的在途瓦片。
    const currentKeys = this.coreTargets.map((tile) =>
      isValidTileId(tile) === null ? formatCanonicalTileKey(tile) : null
    );
    const nextKeys = newCoreTargets.map((tile) =>
      isValidTileId(tile) === null ? formatCanonicalTileKey(tile) : null
    );
    if (
      currentKeys.length === nextKeys.length &&
      !currentKeys.includes(null) &&
      !nextKeys.includes(null) &&
      currentKeys.sort().join(',') === nextKeys.sort().join(',')
    ) {
      this.evaluateReadiness();
      return this.generation;
    }

    // MapLibre 会跨视口复用瓦片对象，保留仍能覆盖新目标的结果和在途请求。
    const validTargets = newCoreTargets.filter((tile) => isValidTileId(tile) === null);
    const retained = new Map<ResourceKey, TrackedTileRecord>();
    const retainedRefs = new Set<object>();
    for (const [key, record] of this.trackedTiles) {
      if (
        !record.tileRef ||
        !validTargets.some((target) => isSameOrDescendantOf(record.id, target))
      ) {
        continue;
      }
      const tileState = (record.tileRef as MapLibreTileLike).state;
      if (
        record.status === 'aborted' ||
        record.status === 'errored' ||
        tileState === 'unloaded' ||
        tileState === 'errored' ||
        (record.status === 'loaded' && (tileState === 'loading' || tileState === 'reloading'))
      ) {
        continue;
      }
      retained.set(key, record);
      retainedRefs.add(record.tileRef);
    }
    this.supersedeActiveTileRefs(retainedRefs);
    this.generation += 1;
    this.coreTargets = newCoreTargets.slice();
    this.resetGenerationTracking();
    for (const [key, record] of retained) {
      this.trackedTiles.set(key, record);
      if (record.tileRef) this.activeTileRefs.add(record.tileRef);
      if (record.status === 'ambiguous-attempt') this.ambiguousAttemptCount += 1;
    }
    this.evaluateReadiness();
    return this.generation;
  }

  setStyleLoaded(loaded: boolean, satelliteSourcePresent = loaded): void {
    if (this.state === 'DISPOSED') return;
    this.styleLoaded = loaded;
    if (satelliteSourcePresent) {
      this.satelliteSourcePresent = true;
    }
    this.evaluateReadiness();
  }

  setSatelliteSourcePresent(present: boolean): void {
    if (this.state === 'DISPOSED') return;
    this.satelliteSourcePresent = present;
    this.evaluateReadiness();
  }

  handleSourceDataLoading(event: SourceDataEventLike): void {
    if (this.state !== 'PRELOADING') return;
    if (event.sourceId !== this.satelliteSourceId) return;
    this.satelliteSourcePresent = true;

    const tileObj = event.tile;
    if (!tileObj || typeof tileObj !== 'object') return;
    if (this.supersededTileRefs.has(tileObj)) return;

    const id = extractCanonicalTileId(tileObj);
    if (!id) return;
    const key = formatCanonicalTileKey(id);

    const prevLoads = this.tileRefLoadCount.get(tileObj) ?? 0;
    const nextLoads = prevLoads + 1;
    this.tileRefLoadCount.set(tileObj, nextLoads);
    this.activeTileRefs.add(tileObj);

    if (nextLoads >= 2 || this.ambiguousTileRefs.has(tileObj)) {
      if (!this.ambiguousTileRefs.has(tileObj)) {
        this.ambiguousTileRefs.add(tileObj);
        this.ambiguousAttemptCount += 1;
      }
      this.trackedTiles.set(key, {
        id,
        status: 'ambiguous-attempt',
        tileRef: tileObj,
      });
      return;
    }

    this.trackedTiles.set(key, {
      id,
      status: 'loading',
      tileRef: tileObj,
    });
  }

  handleSourceData(event: SourceDataEventLike): void {
    if (this.state !== 'PRELOADING') return;
    if (event.sourceId !== this.satelliteSourceId) return;
    this.satelliteSourcePresent = true;

    const tileObj = event.tile;
    if (!tileObj || typeof tileObj !== 'object') {
      this.evaluateReadiness();
      return;
    }
    if (this.supersededTileRefs.has(tileObj)) return;

    const id = extractCanonicalTileId(tileObj);
    if (!id) return;
    const key = formatCanonicalTileKey(id);

    if (this.ambiguousTileRefs.has(tileObj)) {
      this.trackedTiles.set(key, {
        id,
        status: 'ambiguous-attempt',
        tileRef: tileObj,
      });
      return;
    }

    const existing = this.trackedTiles.get(key);
    if (existing && existing.tileRef === tileObj && existing.status === 'ambiguous-attempt') {
      return;
    }

    const tileState = tileObj.state;
    if (tileState === 'errored') {
      this.trackedTiles.set(key, { id, status: 'errored', tileRef: tileObj });
      return;
    }
    if (tileState === 'loading' || tileState === 'reloading' || tileState === 'unloaded') {
      this.activeTileRefs.add(tileObj);
      this.trackedTiles.set(key, { id, status: 'loading', tileRef: tileObj });
      return;
    }

    this.activeTileRefs.add(tileObj);
    this.trackedTiles.set(key, {
      id,
      status: 'loaded',
      tileRef: tileObj,
    });
    this.evaluateReadiness();
  }

  handleSourceDataAbort(event: SourceDataEventLike): void {
    if (this.state !== 'PRELOADING') return;
    if (event.sourceId !== this.satelliteSourceId) return;

    const tileObj = event.tile;
    if (!tileObj || typeof tileObj !== 'object') return;
    if (this.supersededTileRefs.has(tileObj)) return;

    const id = extractCanonicalTileId(tileObj);
    if (!id) return;
    const key = formatCanonicalTileKey(id);

    if (this.ambiguousTileRefs.has(tileObj)) {
      return;
    }

    this.activeTileRefs.add(tileObj);
    this.trackedTiles.set(key, {
      id,
      status: 'aborted',
      tileRef: tileObj,
    });
  }

  handleSourceError(event: SourceErrorEventLike): void {
    if (this.state !== 'PRELOADING') return;
    if (event.sourceId && event.sourceId !== this.satelliteSourceId) return;

    const tileObj = event.tile;
    if (tileObj && typeof tileObj === 'object') {
      if (this.supersededTileRefs.has(tileObj)) return;

      const id = extractCanonicalTileId(tileObj);
      if (!id) {
        this.unresolvedSourceErrorCount += 1;
        return;
      }
      const key = formatCanonicalTileKey(id);
      this.activeTileRefs.add(tileObj);
      if (!this.ambiguousTileRefs.has(tileObj)) {
        this.trackedTiles.set(key, {
          id,
          status: 'errored',
          tileRef: tileObj,
        });
      }
      return;
    }

    if (event.sourceId === this.satelliteSourceId) {
      this.unresolvedSourceErrorCount += 1;
    }
  }

  notifyL1CacheUpdated(): void {
    if (this.state !== 'PRELOADING') return;
    this.evaluateReadiness();
  }

  triggerTimeoutFallback(): boolean {
    if (this.state !== 'PRELOADING') {
      return false;
    }
    this.state = 'TIMEOUT_FALLBACK';
    this.terminalReason = 'timeout-fallback';
    const snap = this.getSnapshot();
    this.onTerminal?.('timeout-fallback', snap);
    return true;
  }

  dispose(): void {
    if (this.state === 'DISPOSED') return;
    this.supersedeActiveTileRefs();
    this.state = 'DISPOSED';
    this.trackedTiles.clear();
  }

  getStrictValidTiles(): CanonicalTileId[] {
    const out: CanonicalTileId[] = [];
    for (const rec of this.trackedTiles.values()) {
      if (rec.status === 'loaded') {
        out.push(rec.id);
      }
    }
    return out;
  }

  getSnapshot(): CoverReadinessSnapshot {
    const strictValidTiles = this.getStrictValidTiles();
    // 预热缓存保存的是实际下载完成的 Z3 瓦片。MapLibre 的封面视口可能直接请求 Z4/Z5。
    const preloadedCoreTiles = this.isPreloadedTileCached
      ? this.coreTargets.filter(
          (tile) => isValidTileId(tile) === null && this.isPreloadedTileCached?.(tile)
        )
      : [];
    const spatial = computeCoreExactSpatialCoverage(this.coreTargets, [
      ...strictValidTiles,
      ...preloadedCoreTiles,
    ]);
    const strictCoveredCoreCount = spatial.coveredTargetCount;

    const l1BasePinCachedCount = L1_BASE_PIN_TILES.reduce(
      (acc, coord) => acc + (this.isBasePinTileCached(coord) ? 1 : 0),
      0,
    );

    const c1ActivePreloading = this.state === 'PRELOADING';
    const c2StyleLoaded = this.styleLoaded;
    const c3NoUnresolvedSourceErrors = this.unresolvedSourceErrorCount === 0;
    const c4HasCoreTargets = this.coreTargets.length > 0;
    const c5SatelliteSourcePresent = this.satelliteSourcePresent;
    const c6L1BasePinPass = l1BasePinCachedCount === L1_BASE_PIN_TILES.length;
    const c7CountCoverage75Pass =
      this.coreTargets.length > 0 &&
      strictCoveredCoreCount * 100 >= this.coreTargets.length * 75;
    const c8SpatialCoverage85Pass = spatial.validInput && spatial.meets85Percent;
    // 缓存预热完成后仍需确认地图源已收到与目标相关的卫星瓦片。
    const c9HasRelevantSourceTile = strictValidTiles.some((tile) =>
      this.coreTargets.some(
        (target) => isValidTileId(target) === null && isSameOrDescendantOf(tile, target)
      )
    );

    return {
      state: this.state,
      generation: this.generation,
      terminalReason: this.terminalReason,
      coreTargetCount: this.coreTargets.length,
      strictValidTileCount: strictValidTiles.length,
      preloadedCoreTileCount: preloadedCoreTiles.length,
      exactCoveredCoreCount: spatial.exactCoveredTargetCount,
      descendantCoveredCoreCount: spatial.descendantCoveredTargetCount,
      strictCoveredCoreCount,
      countCoverageRatio:
        this.coreTargets.length > 0 ? strictCoveredCoreCount / this.coreTargets.length : 0,
      spatialCoverageRatio: spatial.coverageRatio,
      spatialValidInput: spatial.validInput,
      unresolvedSourceErrorCount: this.unresolvedSourceErrorCount,
      ambiguousAttemptCount: this.ambiguousAttemptCount,
      l1BasePinCachedCount,
      conditions: {
        c1ActivePreloading,
        c2StyleLoaded,
        c3NoUnresolvedSourceErrors,
        c4HasCoreTargets,
        c5SatelliteSourcePresent,
        c6L1BasePinPass,
        c7CountCoverage75Pass,
        c8SpatialCoverage85Pass,
        c9HasRelevantSourceTile,
      },
    };
  }

  evaluateReadiness(): boolean {
    if (this.state !== 'PRELOADING') return false;
    const snap = this.getSnapshot();
    const c = snap.conditions;
    const allPass =
      c.c1ActivePreloading &&
      c.c2StyleLoaded &&
      c.c3NoUnresolvedSourceErrors &&
      c.c4HasCoreTargets &&
      c.c5SatelliteSourcePresent &&
      c.c6L1BasePinPass &&
      c.c7CountCoverage75Pass &&
      c.c8SpatialCoverage85Pass &&
      c.c9HasRelevantSourceTile;

    if (!allPass) return false;

    this.state = 'READY';
    this.terminalReason = 'ready';
    const readySnap = this.getSnapshot();
    this.onTerminal?.('ready', readySnap);
    return true;
  }

  private supersedeActiveTileRefs(retainedRefs?: ReadonlySet<object>): void {
    for (const ref of this.activeTileRefs) {
      if (!retainedRefs?.has(ref)) this.supersededTileRefs.add(ref);
    }
    this.activeTileRefs.clear();
  }

  private resetGenerationTracking(): void {
    this.trackedTiles.clear();
    this.unresolvedSourceErrorCount = 0;
    this.ambiguousAttemptCount = 0;
  }
}
