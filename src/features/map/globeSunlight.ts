import type { Map as MapLibreMap } from 'maplibre-gl';

/** 屏幕空间射线探测角度（度，0°=向右，-90°=向上，重点密集覆盖上半弧与左右弧，兼顾完整球体） */
const SCREEN_RAY_ANGLES_DEG = [
  -170, -155, -140, -125, -110, -95, -85, -70, -55, -40, -25, -10,
  10, 35, 65, 90, 115, 145, 170,
] as const;

interface ScreenCircle {
  cx: number;
  cy: number;
  r: number;
}

/** 解 3x3 线性方程组（高斯主元消元），用于 Kåsa 最小二乘圆拟合 */
function solve3x3(m: number[][], b: number[]): [number, number, number] | null {
  const a = [
    [m[0][0], m[0][1], m[0][2], b[0]],
    [m[1][0], m[1][1], m[1][2], b[1]],
    [m[2][0], m[2][1], m[2][2], b[2]],
  ];

  for (let col = 0; col < 3; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 3; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(a[pivot][col]) < 1e-8) {
      return null;
    }
    if (pivot !== col) {
      const tmp = a[col];
      a[col] = a[pivot];
      a[pivot] = tmp;
    }
    const div = a[col][col];
    for (let j = col; j < 4; j += 1) {
      a[col][j] /= div;
    }
    for (let row = 0; row < 3; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j < 4; j += 1) {
        a[row][j] -= factor * a[col][j];
      }
    }
  }

  return [a[0][3], a[1][3], a[2][3]];
}

/** 使用 Kåsa 最小二乘法将若干地球边缘切点拟合为最优屏幕圆 */
function fitCircleLeastSquares(
  points: ReadonlyArray<{ x: number; y: number }>
): ScreenCircle | null {
  if (points.length < 4) {
    return null;
  }

  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x;
    my += p.y;
  }
  mx /= points.length;
  my /= points.length;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;
  let sx = 0;
  let sy = 0;
  const n = points.length;

  for (const p of points) {
    const x = p.x - mx;
    const y = p.y - my;
    const z = x * x + y * y;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }

  const sol = solve3x3(
    [
      [sxx, sxy, sx],
      [sxy, syy, sy],
      [sx, sy, n],
    ],
    [sxz, syz, sz]
  );
  if (!sol) {
    return null;
  }

  const [A, B, C] = sol;
  const cxLocal = A * 0.5;
  const cyLocal = B * 0.5;
  const rSq = C + cxLocal * cxLocal + cyLocal * cyLocal;
  if (!Number.isFinite(rSq) || rSq <= 400) {
    return null;
  }
  const r = Math.sqrt(rSq);
  if (!Number.isFinite(r) || r < 40 || r > 12000) {
    return null;
  }

  return {
    cx: mx + cxLocal,
    cy: my + cyLocal,
    r,
  };
}

/**
 * 往返投影一致性判定：判断屏幕坐标 (x, y) 是否真正落在 3D 地球球体表面上
 * - 落在球面上：unproject -> project 必然回到原点附近（误差 < 2.2px）
 * - 落在球体外黑夜星空中：unproject 会钳制至地平线边缘，project 回屏幕产生明显偏移
 */
function isPointOnGlobeSurface(map: MapLibreMap, x: number, y: number): boolean {
  const ll = map.unproject([x, y]);
  if (!Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) {
    return false;
  }
  const back = map.project(ll);
  if (!Number.isFinite(back.x) || !Number.isFinite(back.y)) {
    return false;
  }
  const dx = back.x - x;
  const dy = back.y - y;
  return dx * dx + dy * dy < 5.0;
}

/**
 * 屏幕空间射线二分探测：直接定位屏幕上真实的地球-太空分界像素并拟合最优圆
 * 在任意 zoom / pitch / padding（含封面升起地平线构图与移动端）下均保持亚像素级贴合
 */
function computeGlobeScreenCircle(map: MapLibreMap): ScreenCircle | null {
  try {
    const canvas = map.getCanvas();
    const viewW = canvas.clientWidth || window.innerWidth || 1440;
    const viewH = canvas.clientHeight || window.innerHeight || 900;
    const maxRayDist = Math.hypot(viewW, viewH) * 1.45;

    const cPt = map.project(map.getCenter());
    if (!Number.isFinite(cPt.x) || !Number.isFinite(cPt.y)) {
      return null;
    }

    // 确认起点在球面上，否则尝试视口中下部常见位置兜底
    let originX = cPt.x;
    let originY = cPt.y;
    if (!isPointOnGlobeSurface(map, originX, originY)) {
      originX = viewW * 0.5;
      originY = viewH * 0.82;
      if (!isPointOnGlobeSurface(map, originX, originY)) {
        return null;
      }
    }

    const edgePoints: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < SCREEN_RAY_ANGLES_DEG.length; i += 1) {
      const rad = (SCREEN_RAY_ANGLES_DEG[i] * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);

      // 先倍增步进找到跨越地球边缘进入太空的区间 [lo, hi]
      let lo = 0;
      let hi = 0;
      let step = 48;
      let foundOutside = false;

      while (step <= maxRayDist) {
        const tx = originX + ux * step;
        const ty = originY + uy * step;
        if (!isPointOnGlobeSurface(map, tx, ty)) {
          hi = step;
          foundOutside = true;
          break;
        }
        lo = step;
        step *= 1.65;
      }

      if (!foundOutside) {
        continue;
      }

      // 在 [lo, hi] 内 10 步二分精炼，误差收敛至 < 0.8px
      for (let iter = 0; iter < 10; iter += 1) {
        const mid = (lo + hi) * 0.5;
        const mx = originX + ux * mid;
        const my = originY + uy * mid;
        if (isPointOnGlobeSurface(map, mx, my)) {
          lo = mid;
        } else {
          hi = mid;
        }
      }

      const ex = originX + ux * lo;
      const ey = originY + uy * lo;
      // 过滤掉离视口过远、受投影极限截断的极端点
      if (
        ex >= -viewW * 0.7 &&
        ex <= viewW * 1.7 &&
        ey >= -viewH * 0.7 &&
        ey <= viewH * 1.7
      ) {
        edgePoints.push({ x: ex, y: ey });
      }
    }

    if (edgePoints.length < 4) {
      return null;
    }

    // 首次拟合后剔除离群点（若有），做一次稳健二次拟合确保弧线完美贴合
    const firstFit = fitCircleLeastSquares(edgePoints);
    if (!firstFit) {
      return null;
    }
    const inliers = edgePoints.filter((p) => {
      const dist = Math.hypot(p.x - firstFit.cx, p.y - firstFit.cy);
      return Math.abs(dist - firstFit.r) <= Math.max(8, firstFit.r * 0.025);
    });
    return inliers.length >= 4 ? (fitCircleLeastSquares(inliers) ?? firstFit) : firstFit;
  } catch {
    return null;
  }
}

/**
 * 贴合 3D 地球球体轮廓的右上角宽广自然太阳日照层
 * - 挂载在 MapLibre <canvas> 之后、所有 Marker 之前，绝不遮挡照片挂卡、路线或菜单
 * - 通过屏幕空间射线二分直接拟合地球真实边缘，误差 < 1px，纯黑动态星空 100% 零污染
 * - 提供宽广柔和的右上角自然太阳受光面、右上瑞利大气临边微光与左下自然立体暗面过渡
 */
export class GlobeSunlightOverlay {
  private readonly layerEl: HTMLDivElement;
  private readonly sphereEl: HTMLDivElement;
  private rafId: number | null = null;
  private destroyed = false;

  constructor(canvasEl: HTMLCanvasElement) {
    this.layerEl = document.createElement('div');
    this.layerEl.className = 'tja-globe-sunlight-layer';
    this.layerEl.setAttribute('aria-hidden', 'true');

    this.sphereEl = document.createElement('div');
    this.sphereEl.className = 'tja-globe-sunlight-sphere';
    this.layerEl.appendChild(this.sphereEl);

    // 紧随 WebGL <canvas> 插入，天然位于所有 .maplibregl-marker 之下
    canvasEl.insertAdjacentElement('afterend', this.layerEl);
  }

  scheduleUpdate(map: MapLibreMap | null, isGlobe: boolean): void {
    if (this.destroyed || this.rafId !== null) {
      return;
    }
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.updateNow(map, isGlobe);
    });
  }

  updateNow(map: MapLibreMap | null, isGlobe: boolean): void {
    if (this.destroyed) {
      return;
    }
    if (!map || !isGlobe) {
      this.layerEl.style.opacity = '0';
      return;
    }

    const zoom = map.getZoom();
    // 当缩放拉近至局部地区（zoom >= 5.2）时平滑淡出，保持近景卫星图原色锐利
    const zoomAlpha = Math.max(0, Math.min(1, 1 - (zoom - 4.0) / 1.2));
    if (zoomAlpha <= 0.01) {
      this.layerEl.style.opacity = '0';
      return;
    }

    const circle = computeGlobeScreenCircle(map);
    if (!circle) {
      this.layerEl.style.opacity = '0';
      return;
    }

    // 微缩 0.5px 避免半像素抗锯齿溢出到纯黑星空外缘
    const r = Math.max(10, circle.r - 0.5);
    const size = r * 2;
    const left = circle.cx - r;
    const top = circle.cy - r;

    this.layerEl.style.opacity = zoomAlpha.toFixed(3);
    this.sphereEl.style.width = `${size.toFixed(1)}px`;
    this.sphereEl.style.height = `${size.toFixed(1)}px`;
    this.sphereEl.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.layerEl.remove();
  }
}
