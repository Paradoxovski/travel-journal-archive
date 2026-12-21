import {
  addProtocol,
  removeProtocol,
  type RequestParameters,
} from 'maplibre-gl';

/**
 * NASA Blue Marble 风格三尺度 3D 球面程序化云层协议（对齐 v3_2_2.html nasa-v2 算法）
 * - 1) 天气尺度大云系 + 科氏力切变 + 真实纬度气候带（ITCZ / 副热带干燥带 / 中纬度风暴带）
 * - 2) 中尺度积云群与锋面云带 + 右上向阳面柔和立体明暗（sunTap）
 * - 3) 高空细丝卷云与柔和云缘侵蚀 + 极区温和衰减防拉扯截断
 * - 性能：采用自适应档位尺寸（96~160px）+ 并发去重 inflight + LRU 缓存，消除主线程卡顿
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

async function renderCloudTilePng(
  z: number,
  x: number,
  y: number,
  profile: CloudQualityProfile
): Promise<ArrayBuffer> {
  const size = z >= 3 ? profile.z3Size : profile.lowZSize;
  const n = 1 << z;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Cannot acquire 2D context for procedural clouds');
  }

  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let py = 0; py < size; py += 1) {
    // 每 36 行温和让出一次事件循环，兼顾出图速度与 60fps 拖拽流畅度，且不因视口微移中断已算进度
    if (py > 0 && py % 36 === 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
    const mercY = Math.PI * (1 - (2 * (y + (py + 0.5) / size)) / n);
    const lat = Math.atan(Math.sinh(mercY));
    const absLat = Math.abs(lat);
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    // 真实纬度气候带云量调制（赤道辐合带 / 温和副热带 / 中纬度西风风暴带，确保中低纬也有自然飘逸的云系）
    const itcz = 0.072 * Math.exp(-Math.pow(lat / 0.23, 2));
    const subtropDry = -0.026 * Math.exp(-Math.pow((absLat - 0.45) / 0.19, 2));
    const stormTrack = 0.078 * Math.exp(-Math.pow((absLat - 0.88) / 0.28, 2));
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

      const synopticGate = smoothstep(0.32, 0.66, largeScale + latMod);
      const rawDensity = largeScale * 0.52 + midScale * 0.34 + fineWisp * 0.14 + latMod;
      const edgeErosion = (0.5 - fineWisp) * 0.15 * (1 - synopticGate);
      const bodyDensity = rawDensity - edgeErosion;

      const bodyAlpha =
        smoothstep(0.42, 0.73, bodyDensity) * (0.4 + 0.6 * synopticGate);
      const cirrusAlpha =
        smoothstep(0.52, 0.81, fineWisp * 0.68 + largeScale * 0.32 + latMod * 0.5) * 0.38;

      const combinedAlpha =
        Math.min(1, Math.max(bodyAlpha, cirrusAlpha) + bodyAlpha * cirrusAlpha * 0.16) *
        polarAtten;

      if (combinedAlpha > 0.012) {
        const idx = (py * size + px) * 4;
        // 沿球面切向东偏北（屏幕右上方 45°）采样云顶明暗，确保云系受光严格来自右上方
        const eastX = -Math.sin(lng);
        const eastZ = Math.cos(lng);
        const sunStep = 0.065;
        const sunTap = valueNoise3(
          (sx + eastX * sunStep) * 4.65 + 7.1,
          (sy + sunStep * 0.85) * 5.05 - 2.3,
          (sz + eastZ * sunStep) * 4.65 + 4.8
        );
        const relief = Math.max(-0.2, Math.min(0.26, (midScale - sunTap) * 0.92));
        const thickness = smoothstep(0.52, 0.84, bodyDensity);
        const lit = Math.max(0, Math.min(1, 0.44 + thickness * 0.46 + relief));

        d[idx] = Math.round(212 + 42 * lit);
        d[idx + 1] = Math.round(222 + 32 * lit);
        d[idx + 2] = Math.round(234 + 21 * lit);
        d[idx + 3] = Math.round(Math.pow(combinedAlpha, 1.06) * 232);
      }
    }
  }

  ctx.putImageData(img, 0, 0);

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

async function generateOrGetCloudTile(
  z: number,
  x: number,
  y: number
): Promise<ArrayBuffer> {
  const key = `${z}/${x}/${y}`;
  const cached = cloudTileCache.get(key);
  if (cached) {
    cloudTileCache.delete(key);
    cloudTileCache.set(key, cached);
    return cached;
  }

  let pending = cloudTileInflight.get(key);
  if (!pending) {
    const profile = getProfile();
    pending = renderCloudTilePng(z, x, y, profile)
      .then((buf) => {
        cloudTileCache.set(key, buf);
        while (cloudTileCache.size > profile.cacheMaxEntries) {
          const oldest = cloudTileCache.keys().next().value;
          if (oldest !== undefined) cloudTileCache.delete(oldest);
          else break;
        }
        return buf;
      })
      .finally(() => {
        cloudTileInflight.delete(key);
      });
    cloudTileInflight.set(key, pending);
  }

  return pending;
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
  const buffer = await generateOrGetCloudTile(z, x, y);
  return { data: buffer.slice(0) };
}

/** 温和预生成 Z1–Z2 共 20 张全球基础云层瓦片（并发 2）并上报真实进度 */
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
  const queue: Array<[number, number, number]> = [];
  for (const item of coords) {
    const key = `${item[0]}/${item[1]}/${item[2]}`;
    if (cloudTileCache.has(key)) {
      done += 1;
    } else {
      queue.push(item);
    }
  }
  onProgress?.(done, total);

  if (queue.length === 0) {
    return;
  }

  let cursor = 0;
  const workers = Array.from({ length: 2 }, async () => {
    while (cursor < queue.length && !signal?.aborted) {
      const [z, x, y] = queue[cursor];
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
  });
}
