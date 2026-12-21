import {
  addProtocol,
  removeProtocol,
  type RequestParameters,
} from 'maplibre-gl';

/** 自定义程序化球面云层协议（零外部授权风险、零 Base64 主包膨胀） */
export const CLOUDS_PROTOCOL = 'clouds';
export const CLOUDS_TILE_URL_TEMPLATE = `${CLOUDS_PROTOCOL}://{z}/{x}/{y}`;

const TILE_SIZE = 256;
const MAX_CACHE_ENTRIES = 96;

/** 快速 3D 值噪声（直接映射球面 3D 单位向量，天然消除经度接缝与极点畸变） */
function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function valueNoise3D(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const zf = fade(z - zi);

  const c000 = hash3(xi, yi, zi);
  const c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi);
  const c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1);
  const c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1);
  const c111 = hash3(xi + 1, yi + 1, zi + 1);

  const x00 = lerp(c000, c100, xf);
  const x10 = lerp(c010, c110, xf);
  const x01 = lerp(c001, c101, xf);
  const x11 = lerp(c011, c111, xf);

  return lerp(lerp(x00, x10, yf), lerp(x01, x11, yf), zf);
}

function fbm3D(x: number, y: number, z: number): number {
  let value = 0;
  let amp = 0.54;
  let freq = 1;
  for (let i = 0; i < 4; i += 1) {
    value += amp * valueNoise3D(x * freq, y * freq, z * freq);
    freq *= 2.08;
    amp *= 0.48;
  }
  return value;
}

/** 渲染单张 256×256 无缝球面程序化柔雾云带 PNG ArrayBuffer */
async function renderCloudTilePng(z: number, x: number, y: number): Promise<ArrayBuffer> {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_SIZE;
  canvas.height = TILE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Cannot acquire 2D context for procedural clouds');
  }

  const imgData = ctx.createImageData(TILE_SIZE, TILE_SIZE);
  const data = imgData.data;
  const tilesPerAxis = 2 ** z;
  const step = 2; // 2×2 采样再平滑填色，显著降低 CPU 耗时且保持云雾柔滑

  for (let py = 0; py < TILE_SIZE; py += step) {
    const ty = (y + (py + 0.5) / TILE_SIZE) / tilesPerAxis;
    const mercY = Math.PI * (1 - 2 * ty);
    const lat = Math.atan(Math.sinh(mercY));
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    // 极区平滑淡出，防止球体南北极帽出现云带堆积
    const absLatDeg = Math.abs((lat * 180) / Math.PI);
    const polarFade =
      absLatDeg > 72 ? Math.max(0, 1 - (absLatDeg - 72) / 14) : 1;
    // 中纬度气旋云带略强、赤道轻柔带状感
    const bandBoost = 0.88 + 0.22 * Math.sin(lat * 2.4) ** 2;

    for (let px = 0; px < TILE_SIZE; px += step) {
      const tx = (x + (px + 0.5) / TILE_SIZE) / tilesPerAxis;
      const lon = tx * Math.PI * 2 - Math.PI;
      const sx = cosLat * Math.cos(lon);
      const sy = sinLat;
      const sz = cosLat * Math.sin(lon);

      // 轻微旋涡域扭曲，模拟大气环流丝缕质感
      const warp = fbm3D(sx * 2.1 + 4.3, sy * 2.1 - 1.7, sz * 2.1 + 2.9);
      const n = fbm3D(
        sx * 3.1 + warp * 1.15,
        sy * 3.8 - warp * 0.75,
        sz * 3.1 + warp * 1.15
      );

      const rawDensity = (n * bandBoost - 0.51) * 2.65;
      const density = Math.max(0, Math.min(1, rawDensity)) * polarFade;
      const alpha = Math.round(density * density * 195);

      for (let dy = 0; dy < step && py + dy < TILE_SIZE; dy += 1) {
        for (let dx = 0; dx < step && px + dx < TILE_SIZE; dx += 1) {
          const idx = ((py + dy) * TILE_SIZE + (px + dx)) * 4;
          data[idx] = 236;
          data[idx + 1] = 244;
          data[idx + 2] = 255;
          data[idx + 3] = alpha;
        }
      }
    }
  }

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
let cloudsRegistered = false;
let cloudsRefCount = 0;

const CLOUD_URL_RE = /^clouds:\/\/(\d+)\/(\d+)\/(\d+)$/;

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
  const key = `${z}/${x}/${y}`;

  const cached = cloudTileCache.get(key);
  if (cached) {
    // 刷新 LRU 位置
    cloudTileCache.delete(key);
    cloudTileCache.set(key, cached);
    return { data: cached.slice(0) };
  }

  const buffer = await renderCloudTilePng(z, x, y);
  cloudTileCache.set(key, buffer);
  while (cloudTileCache.size > MAX_CACHE_ENTRIES) {
    const oldest = cloudTileCache.keys().next().value;
    if (oldest !== undefined) {
      cloudTileCache.delete(oldest);
    } else {
      break;
    }
  }
  return { data: buffer.slice(0) };
}

/** 安全引用计数注册 clouds:// 协议（兼容 React StrictMode 双挂载） */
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

/** 释放 clouds:// 协议引用，归零时安全注销并清缓存 */
export function releaseCloudsProtocol(): void {
  if (cloudsRefCount > 0) {
    cloudsRefCount -= 1;
  }
  if (cloudsRefCount === 0 && cloudsRegistered) {
    removeProtocol(CLOUDS_PROTOCOL);
    cloudsRegistered = false;
    cloudTileCache.clear();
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
  });
}
