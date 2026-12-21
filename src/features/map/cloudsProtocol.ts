import {
  addProtocol,
  removeProtocol,
  type RequestParameters,
} from 'maplibre-gl';
import type { CloudWorkerRequest, CloudWorkerResponse } from './cloudWorker';

/**
 * NASA Blue Marble 风格三尺度 3D 球面程序化云层协议（对齐 v3_2_2.html nasa-v2 算法）
 * - 优先使用独立 Web Worker（cloudWorker.ts）执行全部 3D FBM 噪声数学运算，彻底释放主线程
 * - 若当前环境不支持 Worker 或 Worker 异常，自动静默回退至主线程分片渲染，绝不中断地球渲染
 * - 支持 LRU 内存缓存、并发请求共享去重、真实诊断统计与 HMR/卸载安全销毁
 */
export const CLOUDS_PROTOCOL = 'clouds';
export const CLOUDS_TILE_URL_TEMPLATE = `${CLOUDS_PROTOCOL}://{z}/{x}/{y}`;

const DEG2RAD = Math.PI / 180;

interface CloudQualityProfile {
  lowZSize: number;
  z3Size: number;
  octavesLarge: number;
  octavesMid: number;
  octavesFine: number;
  cacheMaxEntries: number;
}

export interface CloudProtocolStats {
  workerActive: boolean;
  workerFallbackUsed: boolean;
  workerTaskCount: number;
  workerTotalMs: number;
  cacheEntryCount: number;
  cacheTotalBytes: number;
  cacheHits: number;
  cacheMisses: number;
  dedupedRequests: number;
  inflightCount: number;
}

function detectCloudQualityProfile(): CloudQualityProfile {
  const reducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const cores =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 768;
  const lowTier = reducedMotion || isNarrow || cores <= 4;
  return {
    lowZSize: lowTier ? 112 : 144,
    z3Size: lowTier ? 88 : 112,
    octavesLarge: lowTier ? 3 : 4,
    octavesMid: lowTier ? 2 : 3,
    octavesFine: 2,
    cacheMaxEntries: lowTier ? 96 : 160,
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function hash3(ix: number, iy: number, iz: number): number {
  let n = (ix * 374761393 + iy * 668265263 + iz * 2147483647) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3(x: number, y: number, z: number, octaves: number): number {
  let v = 0;
  let a = 0.52;
  let f = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    v += a * valueNoise3(x * f, y * f, z * f);
    norm += a;
    f *= 2.08;
    a *= 0.48;
  }
  return norm > 0 ? v / norm : v;
}

async function computePixelsFallback(
  z: number,
  x: number,
  y: number,
  size: number,
  profile: CloudQualityProfile
): Promise<Uint8ClampedArray> {
  const n = 1 << z;
  const d = new Uint8ClampedArray(size * size * 4);

  for (let py = 0; py < size; py += 1) {
    // 主线程降级模式下每 20 行让出一次事件循环，保障拖动帧率
    if (py > 0 && py % 20 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const mercY = Math.PI * (1 - (2 * (y + (py + 0.5) / size)) / n);
    const lat = Math.atan(Math.sinh(mercY));
    const absLat = Math.abs(lat);
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    const itcz = 0.068 * Math.exp(-Math.pow(lat / 0.21, 2));
    const subtropDry = -0.068 * Math.exp(-Math.pow((absLat - 0.45) / 0.19, 2));
    const stormTrack = 0.065 * Math.exp(-Math.pow((absLat - 0.92) / 0.26, 2));
    const latMod = itcz + subtropDry + stormTrack;

    const polarAtten = 1 - 0.3 * smoothstep(70 * DEG2RAD, 89 * DEG2RAD, absLat);
    const swirl = sinLat * 0.36;

    for (let px = 0; px < size; px += 1) {
      const lng = (((x + (px + 0.5) / size) / n) * 2 - 1) * Math.PI;
      const sx = cosLat * Math.cos(lng);
      const sy = sinLat;
      const sz = cosLat * Math.sin(lng);

      const wx = valueNoise3(sx * 2.1 + 3.17, sy * 2.1 - 1.43, sz * 2.1 + 2.29) - 0.5;
      const wy = valueNoise3(sx * 2.1 - 4.71, sy * 2.1 + 2.91, sz * 2.1 - 1.83) - 0.5;
      const wz = valueNoise3(sx * 2.1 + 1.33, sy * 2.1 + 4.11, sz * 2.1 - 3.67) - 0.5;

      const warpX = sx + wx * 0.46 - sz * swirl * wy;
      const warpY = sy + wy * 0.32;
      const warpZ = sz + wz * 0.46 + sx * swirl * wx;

      const largeScale = fbm3(warpX * 2.15, warpY * 2.45, warpZ * 2.15, profile.octavesLarge);
      const midScale = fbm3(
        (sx + wx * 0.62) * 4.65 + 7.1,
        (sy + wy * 0.48) * 5.05 - 2.3,
        (sz + wz * 0.62) * 4.65 + 4.8,
        profile.octavesMid
      );
      const fineWisp = fbm3(
        (sx + wz * 0.78) * 10.8 - 5.2,
        (sy + wx * 0.42) * 11.4 + 3.7,
        (sz - wy * 0.78) * 10.8 - 1.9,
        profile.octavesFine
      );

      const synopticGate = smoothstep(0.36, 0.7, largeScale + latMod);
      const rawDensity = largeScale * 0.52 + midScale * 0.34 + fineWisp * 0.14 + latMod;
      const edgeErosion = (0.5 - fineWisp) * 0.16 * (1 - synopticGate);
      const bodyDensity = rawDensity - edgeErosion;

      const bodyAlpha =
        smoothstep(0.49, 0.79, bodyDensity) * (0.28 + 0.72 * synopticGate);
      const cirrusAlpha =
        smoothstep(0.58, 0.85, fineWisp * 0.68 + largeScale * 0.32 + latMod * 0.5) * 0.28;

      const combinedAlpha =
        Math.min(1, Math.max(bodyAlpha, cirrusAlpha) + bodyAlpha * cirrusAlpha * 0.15) *
        polarAtten;

      if (combinedAlpha > 0.012) {
        const idx = (py * size + px) * 4;
        const sunTap = valueNoise3(
          (sx + 0.06) * 4.65 + 7.1,
          (sy + 0.05) * 5.05 - 2.3,
          (sz + 0.06) * 4.65 + 4.8
        );
        const relief = Math.max(-0.18, Math.min(0.22, (midScale - sunTap) * 0.85));
        const thickness = smoothstep(0.53, 0.84, bodyDensity);
        const lit = Math.max(0, Math.min(1, 0.42 + thickness * 0.48 + relief));

        d[idx] = Math.round(206 + 40 * lit);
        d[idx + 1] = Math.round(218 + 31 * lit);
        d[idx + 2] = Math.round(232 + 21 * lit);
        d[idx + 3] = Math.round(Math.pow(combinedAlpha, 1.12) * 218);
      }
    }
  }

  return d;
}

// Web Worker 懒创建单例管理
let cloudWorker: Worker | null = null;
let workerUnavailable = false;
let workerReqSeq = 0;
let workerTaskCount = 0;
let workerTotalMs = 0;
const workerPending = new Map<
  number,
  {
    resolve: (res: CloudWorkerResponse) => void;
    reject: (err: unknown) => void;
  }
>();

function getOrCreateCloudWorker(): Worker | null {
  if (workerUnavailable || typeof Worker === 'undefined') {
    return null;
  }
  if (cloudWorker) {
    return cloudWorker;
  }
  try {
    const w = new Worker(new URL('./cloudWorker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (event: MessageEvent<CloudWorkerResponse>) => {
      const pending = workerPending.get(event.data.id);
      if (!pending) return;
      workerPending.delete(event.data.id);
      workerTotalMs += event.data.elapsedMs;
      pending.resolve(event.data);
    };
    w.onerror = () => {
      // Worker 运行期异常时平滑降级到主线程分片渲染并释放
      workerUnavailable = true;
      const entries = Array.from(workerPending.values());
      workerPending.clear();
      for (const p of entries) {
        p.reject(new Error('Cloud worker error'));
      }
      try {
        w.terminate();
      } catch {
        // 忽略释放异常
      }
      if (cloudWorker === w) {
        cloudWorker = null;
      }
    };
    cloudWorker = w;
    return w;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

function terminateCloudWorker(): void {
  if (cloudWorker) {
    try {
      cloudWorker.terminate();
    } catch {
      // 忽略释放异常
    }
    cloudWorker = null;
  }
  const entries = Array.from(workerPending.values());
  workerPending.clear();
  for (const p of entries) {
    p.reject(new Error('Cloud worker terminated'));
  }
}

async function computeCloudPixelsAsync(
  z: number,
  x: number,
  y: number,
  size: number,
  profile: CloudQualityProfile
): Promise<Uint8ClampedArray> {
  const worker = getOrCreateCloudWorker();
  if (worker) {
    workerReqSeq += 1;
    const id = workerReqSeq;
    workerTaskCount += 1;
    const req: CloudWorkerRequest = {
      id,
      z,
      x,
      y,
      size,
      octavesLarge: profile.octavesLarge,
      octavesMid: profile.octavesMid,
      octavesFine: profile.octavesFine,
    };
    try {
      const res = await new Promise<CloudWorkerResponse>((resolve, reject) => {
        workerPending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return new Uint8ClampedArray(res.rgbaBuffer);
    } catch {
      // 若单个 Worker 任务失败，透明回退主线程分片计算，确保云层不丢失
    }
  }
  return computePixelsFallback(z, x, y, size, profile);
}

async function renderCloudTilePng(
  z: number,
  x: number,
  y: number,
  profile: CloudQualityProfile
): Promise<ArrayBuffer> {
  const size = z >= 3 ? profile.z3Size : profile.lowZSize;
  const pixels = await computeCloudPixelsAsync(z, x, y, size, profile);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Cannot acquire 2D context for procedural clouds');
  }

  // 创建标准 ImageData 缓冲区，避免类型收窄冲突
  const imgData = ctx.createImageData(size, size);
  imgData.data.set(pixels);
  ctx.putImageData(imgData, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!blob) {
    throw new Error('Failed to encode procedural cloud tile');
  }
  return blob.arrayBuffer();
}

const cloudTileCache = new Map<string, ArrayBuffer>();
const cloudTileInflight = new Map<string, Promise<ArrayBuffer>>();
let cloudCacheBytes = 0;
let cloudCacheHits = 0;
let cloudCacheMisses = 0;
let cloudDedupedRequests = 0;
let cachedProfile: CloudQualityProfile | null = null;
let cloudsRegistered = false;
let cloudsRefCount = 0;

const CLOUD_URL_RE = /^clouds:\/\/(\d+)\/(\d+)\/(\d+)$/;

function getProfile(): CloudQualityProfile {
  if (!cachedProfile) {
    cachedProfile = detectCloudQualityProfile();
  }
  return cachedProfile;
}

/** 供统一调度器按 P3 优先级预生成单张云层瓦片（共享缓存与去重队列） */
export async function generateOrGetCloudTile(
  z: number,
  x: number,
  y: number
): Promise<{ buffer: ArrayBuffer; cacheHit: boolean }> {
  const key = `${z}/${x}/${y}`;
  const cached = cloudTileCache.get(key);
  if (cached) {
    cloudCacheHits += 1;
    cloudTileCache.delete(key);
    cloudTileCache.set(key, cached);
    return { buffer: cached, cacheHit: true };
  }

  cloudCacheMisses += 1;
  let pending = cloudTileInflight.get(key);
  if (pending) {
    cloudDedupedRequests += 1;
  } else {
    const profile = getProfile();
    pending = renderCloudTilePng(z, x, y, profile)
      .then((buf) => {
        const old = cloudTileCache.get(key);
        if (old) {
          cloudCacheBytes -= old.byteLength;
          cloudTileCache.delete(key);
        }
        cloudTileCache.set(key, buf);
        cloudCacheBytes += buf.byteLength;
        while (cloudTileCache.size > profile.cacheMaxEntries) {
          const oldestKey = cloudTileCache.keys().next().value;
          if (oldestKey === undefined) break;
          const oldestBuf = cloudTileCache.get(oldestKey);
          cloudTileCache.delete(oldestKey);
          if (oldestBuf) {
            cloudCacheBytes = Math.max(0, cloudCacheBytes - oldestBuf.byteLength);
          }
        }
        return buf;
      })
      .finally(() => {
        cloudTileInflight.delete(key);
      });
    cloudTileInflight.set(key, pending);
  }

  const buffer = await pending;
  return { buffer, cacheHit: false };
}

export function isCloudTileCached(z: number, x: number, y: number): boolean {
  return cloudTileCache.has(`${z}/${x}/${y}`);
}

export function getCloudProtocolStats(): CloudProtocolStats {
  return {
    workerActive: Boolean(cloudWorker),
    workerFallbackUsed: workerUnavailable,
    workerTaskCount,
    workerTotalMs,
    cacheEntryCount: cloudTileCache.size,
    cacheTotalBytes: cloudCacheBytes,
    cacheHits: cloudCacheHits,
    cacheMisses: cloudCacheMisses,
    dedupedRequests: cloudDedupedRequests,
    inflightCount: cloudTileInflight.size,
  };
}

async function handleCloudProtocol(
  params: RequestParameters
): Promise<{ data: ArrayBuffer }> {
  const match = CLOUD_URL_RE.exec(params.url);
  if (!match) {
    throw new Error(`Invalid clouds tile URL: ${params.url}`);
  }
  const z = Number.parseInt(match[1], 10);
  const x = Number.parseInt(match[2], 10);
  const y = Number.parseInt(match[3], 10);
  const { buffer } = await generateOrGetCloudTile(z, x, y);
  return { data: buffer.slice(0) };
}

/** 兼容旧调用的温和预生成方法 */
export async function warmCoverCloudTiles(
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  const coords: Array<[number, number, number]> = [];
  for (let z = 1; z <= 2; z += 1) {
    const n = 1 << z;
    for (let x = 0; x < n; x += 1) {
      for (let y = 0; y < n; y += 1) {
        coords.push([z, x, y]);
      }
    }
  }
  const total = coords.length;
  let done = 0;
  let cursor = 0;
  const workers = Array.from({ length: 2 }, async () => {
    while (cursor < coords.length && !signal?.aborted) {
      const [z, x, y] = coords[cursor];
      cursor += 1;
      try {
        await generateOrGetCloudTile(z, x, y);
      } catch {
        // 静默忽略单张云瓦片异常
      } finally {
        done += 1;
        onProgress?.(done, total);
      }
    }
  });
  await Promise.all(workers);
}

export function acquireCloudsProtocol(): boolean {
  cloudsRefCount += 1;
  if (!cloudsRegistered) {
    try {
      addProtocol(CLOUDS_PROTOCOL, handleCloudProtocol);
      cloudsRegistered = true;
    } catch {
      cloudsRefCount = Math.max(0, cloudsRefCount - 1);
      return false;
    }
  }
  return true;
}

export function releaseCloudsProtocol(): void {
  if (cloudsRefCount > 0) {
    cloudsRefCount -= 1;
  }
  if (cloudsRefCount === 0 && cloudsRegistered) {
    removeProtocol(CLOUDS_PROTOCOL);
    cloudsRegistered = false;
    cloudTileCache.clear();
    cloudTileInflight.clear();
    cloudCacheBytes = 0;
    terminateCloudWorker();
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (cloudsRegistered) {
      removeProtocol(CLOUDS_PROTOCOL);
      cloudsRegistered = false;
    }
    cloudsRefCount = 0;
    cloudTileCache.clear();
    cloudTileInflight.clear();
    cloudCacheBytes = 0;
    terminateCloudWorker();
  });
}
