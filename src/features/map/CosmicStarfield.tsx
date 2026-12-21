import { useEffect, useRef } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { MapCameraTelemetry } from '../../types/map';
import styles from './CosmicStarfield.module.css';

interface StarSpec {
  nx: number;
  ny: number;
  layer: 0 | 1 | 2;
  radius: number;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
  twinkleAmp: number;
  color: string;
  hasFlare: boolean;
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
  /** 外部可变相机遥测引用，由 MapController 写入，零 React 重渲染开销 */
  cameraRef: React.MutableRefObject<MapCameraTelemetry>;
  isMobile?: boolean;
}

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
  '236, 244, 255', // 极淡冷白
  '255, 255, 255', // 纯星白
  '255, 244, 224', // 极淡暖白
  '210, 228, 252', // 微蓝恒星
];

function createStarCatalog(compact: boolean): StarSpec[] {
  const rand = mulberry32(20261221);
  const stars: StarSpec[] = [];

  const farCount = compact ? 105 : 210;
  const midCount = compact ? 42 : 84;
  const nearCount = compact ? 8 : 15;

  for (let i = 0; i < farCount; i += 1) {
    stars.push({
      nx: rand(),
      ny: rand(),
      layer: 0,
      radius: 0.45 + rand() * 0.65,
      baseAlpha: 0.16 + rand() * 0.4,
      twinkleSpeed: 0.65 + rand() * 1.5,
      twinklePhase: rand() * Math.PI * 2,
      twinkleAmp: 0.4 + rand() * 0.38,
      color: STAR_PALETTES[Math.floor(rand() * STAR_PALETTES.length)],
      hasFlare: false,
    });
  }

  for (let i = 0; i < midCount; i += 1) {
    stars.push({
      nx: rand(),
      ny: rand(),
      layer: 1,
      radius: 0.8 + rand() * 0.75,
      baseAlpha: 0.36 + rand() * 0.48,
      twinkleSpeed: 0.8 + rand() * 1.7,
      twinklePhase: rand() * Math.PI * 2,
      twinkleAmp: 0.48 + rand() * 0.38,
      color: STAR_PALETTES[Math.floor(rand() * STAR_PALETTES.length)],
      hasFlare: rand() > 0.86,
    });
  }

  for (let i = 0; i < nearCount; i += 1) {
    stars.push({
      nx: rand(),
      ny: rand(),
      layer: 2,
      radius: 1.2 + rand() * 0.75,
      baseAlpha: 0.65 + rand() * 0.32,
      twinkleSpeed: 0.75 + rand() * 1.35,
      twinklePhase: rand() * Math.PI * 2,
      twinkleAmp: 0.4 + rand() * 0.32,
      color: STAR_PALETTES[Math.floor(rand() * 3)],
      hasFlare: rand() > 0.32,
    });
  }

  return stars;
}

function wrapUnit(v: number): number {
  const m = v % 1;
  return m < 0 ? m + 1 : m;
}

/** 离屏预渲染一颗柔和星晕贴图，避免每帧分配几十个 RadialGradient 导致主线程卡顿 */
function createStarHaloSprite(): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = 32;
  sprite.height = 32;
  const sctx = sprite.getContext('2d');
  if (sctx) {
    const g = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(244, 248, 255, 0.72)');
    g.addColorStop(0.32, 'rgba(220, 234, 255, 0.22)');
    g.addColorStop(1, 'rgba(200, 224, 255, 0)');
    sctx.fillStyle = g;
    sctx.fillRect(0, 0, 32, 32);
  }
  return sprite;
}

/**
 * 深邃纯黑动态闪烁星空背景（零大片劣质蓝底、零每帧渐变分配、高帧率轻量绘制）
 * - 专注保留富有生命力的多层独立闪烁星野、温和相机视差与极克制偶发流星
 * - 严格单 Canvas 2D，绝不新建第二 WebGL 上下文，完美衬托写实 3D 地球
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

    const stars = createStarCatalog(isMobile);
    const haloSprite = createStarHaloSprite();

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId: number | null = null;
    let lastDrawTime = 0;
    let nextMeteorAt = performance.now() + 9000 + Math.random() * 12000;

    const meteor: MeteorState = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      length: 78,
    };

    let smoothLng = cameraRef.current.lng;
    let smoothLat = cameraRef.current.lat;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const renderFrame = (now: number) => {
      const cam = cameraRef.current;
      // 当相机放得极近、地球表面已铺满整个视口时自动跳过多余星空绘制以节省 GPU/CPU
      const zoomFade = Math.max(0, Math.min(1, 1 - (cam.zoom - 5.2) * 0.45));
      ctx.clearRect(0, 0, width, height);
      if (zoomFade <= 0.02) {
        return;
      }

      let dLng = cam.lng - smoothLng;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;
      smoothLng += dLng * 0.14;
      smoothLat += (cam.lat - smoothLat) * 0.14;

      const tSec = now * 0.001;
      const slowDriftX = reducedMotion ? 0 : tSec * 0.00035;
      const slowDriftY = reducedMotion ? 0 : tSec * 0.0001;
      const layerParallax = [0.00055, 0.00125, 0.0022] as const;

      for (let i = 0; i < stars.length; i += 1) {
        const s = stars[i];
        const p = layerParallax[s.layer];
        const x = wrapUnit(s.nx - smoothLng * p + slowDriftX * (s.layer + 1)) * width;
        const y = wrapUnit(s.ny + smoothLat * p * 0.75 + slowDriftY * (s.layer + 1)) * height;

        // 双频叠加：主波决定明暗呼吸，次波制造不规则的碎闪；平方波峰让亮起时更像真实的星芒一闪。
        const primaryWave = Math.sin(tSec * s.twinkleSpeed + s.twinklePhase);
        const secondaryWave = Math.sin(
          tSec * s.twinkleSpeed * 2.13 + s.twinklePhase * 1.37
        );
        const shimmer = Math.max(
          0,
          Math.min(1, 0.5 + 0.5 * (primaryWave * 0.82 + secondaryWave * 0.18))
        );
        const twinkle = reducedMotion
          ? 1
          : 1 - s.twinkleAmp + s.twinkleAmp * Math.pow(shimmer, 1.35);
        const alpha = Math.max(0.06, Math.min(1, s.baseAlpha * twinkle * zoomFade));
        const peak = reducedMotion ? 0.55 : Math.pow(shimmer, 2.4);

        if (s.layer === 2) {
          const haloSize = s.radius * (8.6 + peak * 2.4);
          ctx.globalAlpha = alpha * (0.48 + peak * 0.3);
          ctx.drawImage(
            haloSprite,
            x - haloSize * 0.5,
            y - haloSize * 0.5,
            haloSize,
            haloSize
          );
          ctx.globalAlpha = 1;
        }

        if (s.hasFlare) {
          // 中远景的少量十字星芒跟随亮度峰值显现，形成「一闪一闪亮晶晶」的层次而不增加节点。
          const flareLen = s.radius * (s.layer === 2 ? 3.6 : 2.9);
          const flareAlpha = alpha * (0.1 + peak * 0.52);
          if (flareAlpha > 0.035) {
            ctx.strokeStyle = `rgba(${s.color}, ${flareAlpha.toFixed(3)})`;
            ctx.lineWidth = s.layer === 2 ? 0.72 : 0.55;
            ctx.beginPath();
            ctx.moveTo(x - flareLen, y);
            ctx.lineTo(x + flareLen, y);
            ctx.moveTo(x, y - flareLen * 0.86);
            ctx.lineTo(x, y + flareLen * 0.86);
            ctx.stroke();
          }
        }

        ctx.fillStyle = `rgba(${s.color}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, s.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // 偶发极克制的细腻流星
      if (!reducedMotion && zoomFade > 0.7) {
        if (!meteor.active && now >= nextMeteorAt) {
          meteor.active = true;
          meteor.x = width * (0.2 + Math.random() * 0.65);
          meteor.y = height * (0.05 + Math.random() * 0.28);
          const angle = 0.45 + Math.random() * 0.28;
          const speed = 8.5 + Math.random() * 5;
          meteor.vx = Math.cos(angle) * speed;
          meteor.vy = Math.sin(angle) * speed;
          meteor.life = 0;
          meteor.maxLife = 24 + Math.random() * 14;
          meteor.length = 56 + Math.random() * 44;
        }
        if (meteor.active) {
          meteor.x += meteor.vx;
          meteor.y += meteor.vy;
          meteor.life += 1;
          const progress = meteor.life / meteor.maxLife;
          const mAlpha = Math.sin(progress * Math.PI) * 0.45 * zoomFade;
          const tailX = meteor.x - (meteor.vx / 11) * meteor.length;
          const tailY = meteor.y - (meteor.vy / 11) * meteor.length;
          ctx.strokeStyle = `rgba(235, 244, 255, ${mAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.moveTo(meteor.x, meteor.y);
          ctx.lineTo(tailX, tailY);
          ctx.stroke();

          if (meteor.life >= meteor.maxLife) {
            meteor.active = false;
            nextMeteorAt = now + 12000 + Math.random() * 16000;
          }
        }
      }
    };

    // 限制在柔和的 30fps，保证星星自然闪烁同时完全不与 MapLibre WebGL 争抢帧预算
    const minFrameMs = isMobile ? 42 : 33;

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
