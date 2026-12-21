import { useEffect, useRef } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { MapCameraTelemetry } from '../../types/map';
import styles from './CosmicStarfield.module.css';

interface StarSpec {
  /** 归一化基坐标 [0, 1] */
  nx: number;
  ny: number;
  /** 视觉层：0=远景微星 1=中景恒星 2=近景亮星 */
  layer: 0 | 1 | 2;
  radius: number;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
  twinkleAmp: number;
  color: string;
  hasFlare: boolean;
}

interface DustSpec {
  nx: number;
  ny: number;
  r: number;
  alpha: number;
  driftX: number;
  driftY: number;
  color: string;
}

interface MeteorState {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  length: number;
}

export interface CosmicStarfieldProps {
  /** 外部可变相机遥测引用，由 MapController 高频写入，零 React 重渲染开销 */
  cameraRef: React.MutableRefObject<MapCameraTelemetry>;
  /** 移动端适当精简星点数量与帧率 */
  isMobile?: boolean;
}

/** 确定性伪随机数生成器，保证每次加载星空分布自然且无规则重复纹理 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STAR_PALETTES = [
  '226, 238, 255', // 冷蓝白
  '248, 250, 255', // 纯星白
  '255, 241, 214', // 暖金白
  '188, 216, 255', // 淡靛蓝
  '255, 224, 194', // 淡琥珀
];

function createStarCatalog(compact: boolean): {
  stars: StarSpec[];
  dust: DustSpec[];
} {
  const rand = mulberry32(20261221);
  const stars: StarSpec[] = [];

  const farCount = compact ? 115 : 230;
  const midCount = compact ? 48 : 96;
  const nearCount = compact ? 9 : 18;

  // 远景微星：其中 35% 轻微聚拢在一条斜向银河带附近，制造自然宇宙密度变化
  for (let i = 0; i < farCount; i += 1) {
    let nx = rand();
    let ny = rand();
    if (i < farCount * 0.36) {
      const t = rand();
      const spread = (rand() - 0.5) * 0.28 + (rand() - 0.5) * 0.16;
      nx = (t + 1) % 1;
      ny = (0.78 - t * 0.56 + spread + 1) % 1;
    }
    stars.push({
      nx,
      ny,
      layer: 0,
      radius: 0.45 + rand() * 0.7,
      baseAlpha: 0.16 + rand() * 0.38,
      twinkleSpeed: 0.45 + rand() * 1.15,
      twinklePhase: rand() * Math.PI * 2,
      twinkleAmp: 0.18 + rand() * 0.25,
      color: STAR_PALETTES[Math.floor(rand() * STAR_PALETTES.length)],
      hasFlare: false,
    });
  }

  for (let i = 0; i < midCount; i += 1) {
    stars.push({
      nx: rand(),
      ny: rand(),
      layer: 1,
      radius: 0.85 + rand() * 0.85,
      baseAlpha: 0.34 + rand() * 0.46,
      twinkleSpeed: 0.6 + rand() * 1.4,
      twinklePhase: rand() * Math.PI * 2,
      twinkleAmp: 0.2 + rand() * 0.3,
      color: STAR_PALETTES[Math.floor(rand() * STAR_PALETTES.length)],
      hasFlare: false,
    });
  }

  for (let i = 0; i < nearCount; i += 1) {
    stars.push({
      nx: rand(),
      ny: rand(),
      layer: 2,
      radius: 1.35 + rand() * 0.95,
      baseAlpha: 0.62 + rand() * 0.34,
      twinkleSpeed: 0.5 + rand() * 0.95,
      twinklePhase: rand() * Math.PI * 2,
      twinkleAmp: 0.18 + rand() * 0.22,
      color: STAR_PALETTES[Math.floor(rand() * 3)],
      hasFlare: rand() > 0.35,
    });
  }

  const dustCount = compact ? 14 : 26;
  const dust: DustSpec[] = [];
  for (let i = 0; i < dustCount; i += 1) {
    dust.push({
      nx: rand(),
      ny: rand(),
      r: 0.6 + rand() * 1.4,
      alpha: 0.06 + rand() * 0.12,
      driftX: (rand() - 0.5) * 0.0028,
      driftY: (rand() - 0.5) * 0.0018,
      color: i % 3 === 0 ? '255, 224, 186' : '180, 214, 255',
    });
  }

  return { stars, dust };
}

function wrapUnit(v: number): number {
  const m = v % 1;
  return m < 0 ? m + 1 : m;
}

/**
 * 电影感多层宇宙动态星空背景
 * - 单 Canvas 2D 实现，绝不占用第二个 WebGL 上下文
 * - 三层视差星野 + 独立异步闪烁 + 柔和斜向银河/星云 + 偶发克制流星 + 微弱飘动星尘
 * - 自动响应 MapController 相机 (lng, lat, zoom) 视差、页面切后台暂停与 prefers-reduced-motion 静帧模式
 */
export function CosmicStarfield({
  cameraRef,
  isMobile = false,
}: CosmicStarfieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const { stars, dust } = createStarCatalog(isMobile);
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId: number | null = null;
    let lastDrawTime = 0;
    let nextMeteorAt = performance.now() + 7000 + Math.random() * 9000;

    const meteor: MeteorState = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      length: 90,
    };

    // 平滑插值后的视差偏移，避免拖动地图瞬间星空跳变
    let smoothLng = cameraRef.current.lng;
    let smoothLat = cameraRef.current.lat;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawNebulaAndMilkyWay = (px: number, py: number, zoomFade: number) => {
      ctx.save();
      ctx.globalAlpha = zoomFade;

      // 斜向柔和银河光带：重心适度偏向上半深空区域，与下方升起的巨大地球地平线自然呼应
      ctx.translate(width * 0.56 + px * 0.3, height * 0.32 + py * 0.3);
      ctx.rotate(-0.32);
      const mwGrad = ctx.createLinearGradient(0, -height * 0.22, 0, height * 0.22);
      mwGrad.addColorStop(0, 'rgba(26, 44, 88, 0)');
      mwGrad.addColorStop(0.3, 'rgba(42, 70, 134, 0.11)');
      mwGrad.addColorStop(0.5, 'rgba(132, 166, 232, 0.14)');
      mwGrad.addColorStop(0.7, 'rgba(84, 62, 136, 0.095)');
      mwGrad.addColorStop(1, 'rgba(26, 44, 88, 0)');
      ctx.fillStyle = mwGrad;
      ctx.fillRect(-width * 0.95, -height * 0.22, width * 1.9, height * 0.44);
      ctx.restore();

      // 三团柔和星云：主光辉重心位于右上角并广域延展，与地球右上角主光照方向自然统一
      const clouds = [
        {
          cx: width * 0.8 + px * 0.45,
          cy: height * 0.2 + py * 0.4,
          r: Math.max(width, height) * 0.48,
          c0: 'rgba(68, 128, 222, 0.20)',
          c1: 'rgba(20, 42, 88, 0)',
        },
        {
          cx: width * 0.62 + px * 0.4,
          cy: height * 0.28 + py * 0.45,
          r: Math.max(width, height) * 0.4,
          c0: 'rgba(104, 86, 174, 0.12)',
          c1: 'rgba(24, 18, 48, 0)',
        },
        {
          cx: width * 0.88 + px * 0.35,
          cy: height * 0.42 + py * 0.35,
          r: Math.max(width, height) * 0.34,
          c0: 'rgba(182, 134, 96, 0.085)',
          c1: 'rgba(30, 18, 14, 0)',
        },
      ];

      for (const cloud of clouds) {
        const g = ctx.createRadialGradient(
          cloud.cx,
          cloud.cy,
          0,
          cloud.cx,
          cloud.cy,
          cloud.r
        );
        g.addColorStop(0, cloud.c0);
        g.addColorStop(1, cloud.c1);
        ctx.save();
        ctx.globalAlpha = zoomFade;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cloud.cx, cloud.cy, cloud.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    const renderFrame = (now: number) => {
      const cam = cameraRef.current;
      // 当相机放得非常近（铺满地球表面）时，柔和降低星空绘制开销与亮度
      const zoomFade = Math.max(0.18, Math.min(1, 1 - (cam.zoom - 4.8) * 0.16));

      // 平滑相机视差插值（处理跨越 ±180 经线）
      let dLng = cam.lng - smoothLng;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;
      smoothLng += dLng * 0.14;
      smoothLat += (cam.lat - smoothLat) * 0.14;

      const tSec = now * 0.001;
      const slowDriftX = reducedMotion ? 0 : tSec * 0.00055;
      const slowDriftY = reducedMotion ? 0 : tSec * 0.00018;

      ctx.clearRect(0, 0, width, height);

      const nebulaPx = -(smoothLng / 360) * 90;
      const nebulaPy = (smoothLat / 180) * 60;
      drawNebulaAndMilkyWay(nebulaPx, nebulaPy, zoomFade);

      const layerParallax = [0.00065, 0.00145, 0.0026] as const;

      for (let i = 0; i < stars.length; i += 1) {
        const s = stars[i];
        const p = layerParallax[s.layer];
        const x = wrapUnit(s.nx - smoothLng * p + slowDriftX * (s.layer + 1)) * width;
        const y = wrapUnit(s.ny + smoothLat * p * 0.8 + slowDriftY * (s.layer + 1)) * height;

        const twinkle = reducedMotion
          ? 1
          : 1 -
            s.twinkleAmp * 0.5 +
            Math.sin(tSec * s.twinkleSpeed + s.twinklePhase) * (s.twinkleAmp * 0.5);
        const alpha = Math.max(0.05, Math.min(1, s.baseAlpha * twinkle * zoomFade));

        if (s.layer === 2) {
          // 近景亮星柔和光晕
          const haloR = s.radius * 5.2;
          const halo = ctx.createRadialGradient(x, y, 0, x, y, haloR);
          halo.addColorStop(0, `rgba(${s.color}, ${(alpha * 0.52).toFixed(3)})`);
          halo.addColorStop(0.45, `rgba(${s.color}, ${(alpha * 0.14).toFixed(3)})`);
          halo.addColorStop(1, `rgba(${s.color}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(x, y, haloR, 0, Math.PI * 2);
          ctx.fill();

          if (s.hasFlare) {
            const flareLen = s.radius * (3.6 + (twinkle - 0.85) * 3);
            ctx.strokeStyle = `rgba(${s.color}, ${(alpha * 0.34).toFixed(3)})`;
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.moveTo(x - flareLen, y);
            ctx.lineTo(x + flareLen, y);
            ctx.moveTo(x, y - flareLen * 0.85);
            ctx.lineTo(x, y + flareLen * 0.85);
            ctx.stroke();
          }
        }

        ctx.fillStyle = `rgba(${s.color}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, s.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // 缓慢飘动的微弱星尘
      for (let i = 0; i < dust.length; i += 1) {
        const d = dust[i];
        const dx = wrapUnit(d.nx + (reducedMotion ? 0 : tSec * d.driftX) - smoothLng * 0.0018) * width;
        const dy = wrapUnit(d.ny + (reducedMotion ? 0 : tSec * d.driftY) + smoothLat * 0.0012) * height;
        ctx.fillStyle = `rgba(${d.color}, ${(d.alpha * zoomFade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(dx, dy, d.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 少量偶发克制流星（减弱动态或低帧缩放时不触发）
      if (!reducedMotion && zoomFade > 0.55) {
        if (!meteor.active && now >= nextMeteorAt) {
          meteor.active = true;
          meteor.x = width * (0.15 + Math.random() * 0.7);
          meteor.y = height * (0.06 + Math.random() * 0.34);
          const angle = 0.42 + Math.random() * 0.32;
          const speed = 9 + Math.random() * 6;
          meteor.vx = Math.cos(angle) * speed;
          meteor.vy = Math.sin(angle) * speed;
          meteor.life = 0;
          meteor.maxLife = 28 + Math.random() * 18;
          meteor.length = 64 + Math.random() * 54;
        }
        if (meteor.active) {
          meteor.x += meteor.vx;
          meteor.y += meteor.vy;
          meteor.life += 1;
          const progress = meteor.life / meteor.maxLife;
          const mAlpha = Math.sin(progress * Math.PI) * 0.55 * zoomFade;
          const tailX = meteor.x - (meteor.vx / 12) * meteor.length;
          const tailY = meteor.y - (meteor.vy / 12) * meteor.length;
          const mg = ctx.createLinearGradient(meteor.x, meteor.y, tailX, tailY);
          mg.addColorStop(0, `rgba(232, 244, 255, ${mAlpha.toFixed(3)})`);
          mg.addColorStop(1, 'rgba(180, 210, 255, 0)');
          ctx.strokeStyle = mg;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(meteor.x, meteor.y);
          ctx.lineTo(tailX, tailY);
          ctx.stroke();

          if (meteor.life >= meteor.maxLife) {
            meteor.active = false;
            nextMeteorAt = now + 9500 + Math.random() * 14000;
          }
        }
      }
    };

    const minFrameMs = isMobile ? 33 : 20;

    const tick = (now: number) => {
      if (document.hidden) {
        rafId = null;
        return;
      }
      if (now - lastDrawTime >= minFrameMs) {
        lastDrawTime = now;
        renderFrame(now);
      }
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const startLoop = () => {
      if (rafId !== null || document.hidden) {
        return;
      }
      renderFrame(performance.now());
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else {
        startLoop();
      }
    };

    resize();
    startLoop();

    const ro = new ResizeObserver(() => {
      resize();
      renderFrame(performance.now());
    });
    ro.observe(canvas);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      ro.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
  }, [cameraRef, isMobile, reducedMotion]);

  return (
    <div className={styles.starfieldLayer} aria-hidden="true">
      <canvas ref={canvasRef} className={styles.canvas} />
    </div>
  );
}
