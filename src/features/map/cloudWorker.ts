/**
 * 程序化球面云层纯计算 Web Worker
 * - 严格保留 v3_2_2.html NASA Blue Marble 三尺度 3D 球面 FBM 气候带噪声数学公式与色值
 * - 将高密度浮点噪声运算彻底移出主线程，以 Transferable ArrayBuffer 零拷贝回传 RGBA 像素缓冲区
 */

const DEG2RAD = Math.PI / 180;

export interface CloudWorkerRequest {
  id: number;
  z: number;
  x: number;
  y: number;
  size: number;
  octavesLarge: number;
  octavesMid: number;
  octavesFine: number;
}

export interface CloudWorkerResponse {
  id: number;
  size: number;
  rgbaBuffer: ArrayBuffer;
  elapsedMs: number;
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

function computeCloudPixels(req: CloudWorkerRequest): Uint8ClampedArray {
  const { z, x, y, size, octavesLarge, octavesMid, octavesFine } = req;
  const n = 1 << z;
  const d = new Uint8ClampedArray(size * size * 4);

  for (let py = 0; py < size; py += 1) {
    const mercY = Math.PI * (1 - (2 * (y + (py + 0.5) / size)) / n);
    const lat = Math.atan(Math.sinh(mercY));
    const absLat = Math.abs(lat);
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    // 严格还原 v3_2_2.html 真实纬度气候带云量调制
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

      const largeScale = fbm3(warpX * 2.15, warpY * 2.45, warpZ * 2.15, octavesLarge);
      const midScale = fbm3(
        (sx + wx * 0.62) * 4.65 + 7.1,
        (sy + wy * 0.48) * 5.05 - 2.3,
        (sz + wz * 0.62) * 4.65 + 4.8,
        octavesMid
      );
      const fineWisp = fbm3(
        (sx + wz * 0.78) * 10.8 - 5.2,
        (sy + wx * 0.42) * 11.4 + 3.7,
        (sz - wy * 0.78) * 10.8 - 1.9,
        octavesFine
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

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<CloudWorkerRequest>) => void) | null;
  postMessage: (message: CloudWorkerResponse, transfer: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<CloudWorkerRequest>) => {
  const start = performance.now();
  const pixels = computeCloudPixels(event.data);
  const rgbaBuffer = pixels.buffer as ArrayBuffer;
  const response: CloudWorkerResponse = {
    id: event.data.id,
    size: event.data.size,
    rgbaBuffer,
    elapsedMs: Math.round(performance.now() - start),
  };
  workerScope.postMessage(response, [rgbaBuffer]);
};
