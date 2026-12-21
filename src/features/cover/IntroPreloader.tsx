import { useEffect, useState } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import styles from './IntroPreloader.module.css';

export interface IntroPreloaderProps {
  /** 是否需要执行开场（有浏览快照或已进入档案馆时直接跳过） */
  enabled: boolean;
  /** 地图核心引擎是否已就绪 */
  mapReady: boolean;
  /** 公开档案馆业务数据是否已就绪 */
  dataReady: boolean;
  /** 动态轮播的经纬度足迹提示（优先取真实地点坐标） */
  coordHints?: readonly string[];
  onFinished?: () => void;
}

const DEFAULT_COORD_HINTS = [
  '30.6570° N · 104.0665° E · ARCHIVE ORBIT',
  '35.0211° N · 135.7538° E · KYOTO MERIDIAN',
  '64.1355° N · 21.8954° W · NORTH ATLANTIC',
];

const HARD_TIMEOUT_MS = 2800;

/**
 * 阶段一：轻量轨道遥测开场预加载
 * - 真实跟踪 mapReady + dataReady 首屏状态，绝不伪造长时间阻塞
 * - 含 2.8s 硬超时兜底与 prefers-reduced-motion 极速退场
 */
export function IntroPreloader({
  enabled,
  mapReady,
  dataReady,
  coordHints,
  onFinished,
}: IntroPreloaderProps) {
  const reducedMotion = useReducedMotion();
  const [removed, setRemoved] = useState(!enabled);
  const [fading, setFading] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [tickerIndex, setTickerIndex] = useState(0);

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

  const progress = timedOut
    ? 100
    : Math.min(
        100,
        24 + (mapReady ? 48 : 16) + (dataReady ? 28 : 0)
      );

  const readyToDismiss =
    !enabled || timedOut || (mapReady && (dataReady || reducedMotion));

  useEffect(() => {
    if (!enabled || removed || !readyToDismiss) {
      return;
    }
    if (reducedMotion) {
      setRemoved(true);
      onFinished?.();
      return;
    }

    setSweeping(true);
    const fadeTimer = setTimeout(() => {
      setFading(true);
    }, 340);
    const removeTimer = setTimeout(() => {
      setRemoved(true);
      onFinished?.();
    }, 1040);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(removeTimer);
    };
  }, [enabled, removed, readyToDismiss, reducedMotion, onFinished]);

  if (removed) {
    return null;
  }

  const wireOffset = Math.round(1400 * (1 - progress / 100));
  const arcOffset = Math.round(1200 * (1 - progress / 100));
  const statusDetail =
    progress >= 100
      ? '轨道同步完成 · 正在呈现卫星地球'
      : mapReady
        ? '地球引擎已就绪 · 正在载入馆藏坐标'
        : '正在初始化 WebGL 3D 卫星轨道';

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
        viewBox="0 0 1200 720"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="tjaHorizonGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgba(96, 165, 250, 0)" />
            <stop offset="32%" stopColor="rgba(125, 195, 255, 0.85)" />
            <stop offset="52%" stopColor="rgba(251, 191, 108, 0.92)" />
            <stop offset="72%" stopColor="rgba(125, 195, 255, 0.78)" />
            <stop offset="100%" stopColor="rgba(96, 165, 250, 0)" />
          </linearGradient>
        </defs>

        {/* 经纬线框球体 */}
        <g transform="translate(600, 360)">
          <circle
            r="220"
            className={styles.wirePath}
            style={{ strokeDashoffset: wireOffset }}
          />
          <ellipse
            rx="220"
            ry="88"
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.92) }}
          />
          <ellipse
            rx="126"
            ry="220"
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.86) }}
          />
          <ellipse
            rx="56"
            ry="220"
            className={styles.wirePath}
            style={{ strokeDashoffset: Math.round(wireOffset * 0.8) }}
          />
        </g>

        {/* 地平线晨光弧线 */}
        <path
          d="M 140 525 Q 600 350 1060 525"
          className={styles.horizonGlow}
          style={{ strokeDashoffset: arcOffset }}
        />
        <path
          d="M 140 525 Q 600 350 1060 525"
          className={styles.horizonArc}
          style={{ strokeDashoffset: arcOffset }}
        />
      </svg>

      <div className={styles.dawnSweep} aria-hidden="true" />

      <div className={styles.hud}>
        <div className={styles.ticker}>{hints[tickerIndex]}</div>
        <div className={styles.progressRow}>
          <span>ORBIT TELEMETRY</span>
          <div className={styles.progressBar}>
            <div
              className={styles.progressFill}
              style={{ width: `${progress}%` }}
            />
          </div>
          <span>{progress}%</span>
        </div>
        <div className={styles.detail}>{statusDetail}</div>
      </div>
    </div>
  );
}
