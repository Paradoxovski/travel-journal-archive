import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { CoverReadinessTerminalReason } from '../../types/map';
import styles from './IntroPreloader.module.css';

export interface IntroPreloaderProps {
  /** 是否需要执行开场（有浏览快照或已进入档案馆时直接跳过） */
  enabled: boolean;
  /** 地图底图与球面云层真实预加载进度（0–100） */
  preloadProgress: number;
  /** 当前预加载阶段提示文字 */
  preloadStage: string;
  /** 地图核心瓦片、云层与首帧是否已预渲染完成 */
  preloadReady: boolean;
  /** 封面就绪终态原因（只读诊断透传，不改变既有 5800ms / 280ms / 1020ms 时序） */
  preloadTerminalReason?: CoverReadinessTerminalReason;
  /** 公开档案馆业务数据是否已就绪 */
  dataReady: boolean;
  /** 是否为移动端窄屏（用于精准匹配首页封面地球地平线弧度） */
  isMobile?: boolean;
  /** 动态轮播的经纬度足迹提示（优先取真实地点坐标） */
  coordHints?: readonly string[];
  /** 黑幕正式开始淡出时触发一次（用于与封面标语入场叠化） */
  onFadingStart?: () => void;
  onFinished?: () => void;
}

const DEFAULT_COORD_HINTS = [
  '30.6570° N · 104.0665° E · ARCHIVE ORBIT',
  '35.0211° N · 135.7538° E · KYOTO MERIDIAN',
  '64.1355° N · 21.8954° W · NORTH ATLANTIC',
];

/** 弱网硬超时兜底，保证绝不会永久卡在加载幕布，同时给移动端足够时间预加载首屏底图 */
const HARD_TIMEOUT_MS = 5800;

/**
 * 阶段一：真实预加载 × 像素级同轮廓地平线光弧开场幕布
 * - 桌面端与移动端均采用与真实首页封面地球（computeCoverCameraPose）实测弦高反算的精确圆方程，
 *   所有经纬线严格使用 SVG clipPath 裁剪于球体圆盘内部，绝不出现越界尖顶，
 *   淡出时与真实 3D 卫星地球无缝重合显影
 * - 真实跟踪 Z0–Z2 全球底图 + 封面/探索中心 Z3–Z4 瓦片 + 云层预生成 + 首帧 idle 进度
 * - 退场时通知 MapController 开启地球自转，消除加载期抢占带宽
 */
export function IntroPreloader({
  enabled,
  preloadProgress,
  preloadStage,
  preloadReady,
  preloadTerminalReason: _preloadTerminalReason,
  dataReady,
  isMobile = false,
  coordHints,
  onFadingStart,
  onFinished,
}: IntroPreloaderProps) {
  const reducedMotion = useReducedMotion();
  const [removed, setRemoved] = useState(!enabled);
  const [fading, setFading] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [tickerIndex, setTickerIndex] = useState(0);
  const fadingNotifiedRef = useRef(false);

  const hints =
    coordHints && coordHints.length > 0 ? coordHints : DEFAULT_COORD_HINTS;

  useEffect(() => {
    if (!enabled) {
      setRemoved(true);
      return;
    }
    const timeoutId = setTimeout(() => {
      setTimedOut(true);
    }, HARD_TIMEOUT_MS);

    const tickerId = setInterval(() => {
      setTickerIndex((i) => (i + 1) % hints.length);
    }, 850);

    return () => {
      clearTimeout(timeoutId);
      clearInterval(tickerId);
    };
  }, [enabled, hints.length]);

  // 真实融合：地图瓦片与云层预渲染占 85%，业务数据占 15%
  const rawProgress = Math.round(
    Math.max(0, Math.min(100, preloadProgress)) * 0.85 + (dataReady ? 15 : 0)
  );
  const progress = timedOut ? 100 : preloadReady && dataReady ? 100 : rawProgress;

  const readyToDismiss =
    !enabled || timedOut || (preloadReady && (dataReady || reducedMotion));

  useEffect(() => {
    if (!enabled || removed || !readyToDismiss) {
      return;
    }
    if (reducedMotion) {
      if (!fadingNotifiedRef.current) {
        fadingNotifiedRef.current = true;
        onFadingStart?.();
      }
      setRemoved(true);
      onFinished?.();
      return;
    }

    setSweeping(true);
    const fadeTimer = setTimeout(() => {
      setFading(true);
      if (!fadingNotifiedRef.current) {
        fadingNotifiedRef.current = true;
        onFadingStart?.();
      }
    }, 280);
    const removeTimer = setTimeout(() => {
      setRemoved(true);
      onFinished?.();
    }, 1020);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(removeTimer);
    };
  }, [enabled, removed, readyToDismiss, reducedMotion, onFadingStart, onFinished]);

  if (removed) {
    return null;
  }

  const wireOffset = Math.round(1600 * (1 - progress / 100));
  const arcOffset = Math.round(1600 * (1 - progress / 100));
  const statusDetail =
    progress >= 100
      ? '卫星底图与球面云层预渲染完成 · 正在呈现首页地球'
      : preloadStage || '正在预加载全球卫星瓦片与球面云层…';

  // 基于真实首页封面截图反算的精确球体圆参数（cx, cy, r），确保弧顶与两侧切边 1:1 吻合
  // - 桌面端 1440×900：弧顶 y=556（61.8%），触底 x≈18/1422 -> R=888, cy=1444
  // - 移动端 390×844：弧顶 y=574（68.0%），左右出界微弧 -> R=325, cy=899
  const geo = isMobile
    ? {
        viewBox: '0 0 390 844',
        cx: 195,
        cy: 899,
        r: 325,
        arcD: 'M -40 660 A 325 325 0 0 1 430 660',
        arcLen: 560,
        apexY: 128,
        rayBottomY: 844,
        rayTargetsX: [-24, 108, 282, 414],
      }
    : {
        viewBox: '0 0 1440 900',
        cx: 720,
        cy: 1444,
        r: 888,
        arcD: 'M 18 900 A 888 888 0 0 1 1422 900',
        arcLen: 1560,
        apexY: 92,
        rayBottomY: 900,
        rayTargetsX: [110, 480, 960, 1330],
      };

  const scaledArcOffset = Math.round(geo.arcLen * (1 - progress / 100));
  const rayOffset = Math.round(1200 * (1 - Math.min(1, progress / 90)));
  const topY = geo.cy - geo.r;
  const clipId = isMobile ? 'tjaEarthClipMobile' : 'tjaEarthClipDesktop';

  return (
    <div
      className={`${styles.preloader} ${sweeping ? styles.sweeping : ''} ${
        fading ? styles.done : ''
      }`}
      aria-label="正在载入旅行手账档案馆地球轨道"
      data-testid="intro-preloader"
    >
      <svg
        className={styles.svgStage}
        viewBox={geo.viewBox}
        preserveAspectRatio="xMidYMax slice"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="tjaHorizonGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgba(56, 139, 253, 0.08)" />
            <stop offset="28%" stopColor="rgba(125, 196, 255, 0.9)" />
            <stop offset="56%" stopColor="rgba(255, 255, 255, 0.98)" />
            <stop offset="80%" stopColor="rgba(251, 182, 92, 0.92)" />
            <stop offset="100%" stopColor="rgba(245, 130, 66, 0.12)" />
          </linearGradient>
          <clipPath id={clipId}>
            <circle cx={geo.cx} cy={geo.cy} r={geo.r} />
          </clipPath>
        </defs>

        {/* 从顶端极点对称向下延伸的四条透视放射线（参考样板 V3.2.3 构图，不受球盘裁剪） */}
        <g aria-hidden="true">
          {geo.rayTargetsX.map((tx, idx) => (
            <line
              key={tx}
              x1={geo.cx}
              y1={geo.apexY}
              x2={tx}
              y2={geo.rayBottomY}
              className={styles.apexRay}
              style={{
                strokeDashoffset: Math.round(rayOffset * (1 + idx * 0.04)),
              }}
            />
          ))}
          <circle
            cx={geo.cx}
            cy={geo.apexY}
            r={isMobile ? 1.8 : 2.2}
            className={styles.apexPoint}
            style={{ opacity: progress > 0 ? 1 : 0 }}
          />
        </g>

        {/* 所有球内经纬线严格裁剪在真实封面地球圆盘内部 */}
        <g clipPath={`url(#${clipId})`}>
          <circle
            cx={geo.cx}
            cy={geo.cy}
            r={geo.r}
            className={styles.wirePath}
            style={{ strokeDashoffset: wireOffset }}
          />
          {/* 同心纬线弧 */}
          <ellipse
            cx={geo.cx}
            cy={topY + geo.r * 0.24}
            rx={geo.r * 0.72}
            ry={geo.r * 0.15}
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.9) }}
          />
          <ellipse
            cx={geo.cx}
            cy={topY + geo.r * 0.48}
            rx={geo.r * 0.92}
            ry={geo.r * 0.22}
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.85) }}
          />
          <ellipse
            cx={geo.cx}
            cy={topY + geo.r * 0.72}
            rx={geo.r * 0.99}
            ry={geo.r * 0.28}
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.82) }}
          />
          {/* 同球心经线弧 */}
          <line
            x1={geo.cx}
            y1={topY}
            x2={geo.cx}
            y2={geo.cy}
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.8) }}
          />
          <ellipse
            cx={geo.cx}
            cy={geo.cy}
            rx={geo.r * 0.34}
            ry={geo.r}
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.78) }}
          />
          <ellipse
            cx={geo.cx}
            cy={geo.cy}
            rx={geo.r * 0.66}
            ry={geo.r}
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.76) }}
          />
        </g>

        {/* 与首页真实地球边缘完全重合的地平线大气光弧 */}
        <path
          d={geo.arcD}
          className={styles.horizonGlow}
          style={{
            strokeDasharray: geo.arcLen,
            strokeDashoffset: scaledArcOffset,
          }}
        />
        <path
          d={geo.arcD}
          className={styles.horizonArc}
          style={{
            strokeDasharray: geo.arcLen,
            strokeDashoffset: arcOffset === 0 ? 0 : scaledArcOffset,
          }}
        />
      </svg>

      <div className={styles.dawnSweep} aria-hidden="true" />

      <div className={styles.hud}>
        <div className={styles.ticker}>{hints[tickerIndex]}</div>
        <div className={styles.progressRow}>
          <span>ORBITAL SYNC</span>
          <div className={styles.progressBar}>
            <div
              className={styles.progressFill}
              style={{ width: `${progress}%` }}
            />
          </div>
          <span>{String(progress).padStart(2, '0')}%</span>
        </div>
        <div className={styles.detail}>{statusDetail}</div>
      </div>
    </div>
  );
}
