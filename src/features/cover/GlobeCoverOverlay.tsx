import { useEffect, useState } from 'react';
import type { TripWithStops } from '../../types/domain';
import styles from './GlobeCoverOverlay.module.css';

export interface GlobeCoverOverlayProps {
  visible: boolean;
  isMobile?: boolean;
  trips: readonly TripWithStops[];
  locationCount: number;
  journalCount: number;
  projectScreenToLngLat?: (x: number, y: number) => [number, number] | null;
  onEnterArchive: (targetTripId?: string | null) => void;
}

function formatCursorCoords(lng: number, lat: number): string {
  const latStr = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}`;
  const lngStr = `${Math.abs(lng).toFixed(2)}° ${lng >= 0 ? 'E' : 'W'}`;
  return `${latStr} · ${lngStr} · 点击飞入`;
}

/**
 * 共享单实例 3D 地球的 Editorial 封面叠加层
 * - 主容器 pointer-events: none，用户可在封面阶段直接拖拽旋转或点击底部真实 3D 地球
 * - 桌面端跟随鼠标实时显示经纬度瞄准镜，点击地球任意坐标平滑飞入档案馆
 */
export function GlobeCoverOverlay({
  visible,
  isMobile = false,
  trips,
  locationCount,
  journalCount,
  projectScreenToLngLat,
  onEnterArchive,
}: GlobeCoverOverlayProps) {
  const [aboutOpen, setAboutOpen] = useState(false);
  const [cursorInfo, setCursorInfo] = useState<{
    x: number;
    y: number;
    label: string;
  } | null>(null);

  useEffect(() => {
    if (!visible || isMobile || !projectScreenToLngLat) {
      setCursorInfo(null);
      return;
    }
    const handleMove = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('button, a, [role="dialog"]')) {
        setCursorInfo(null);
        return;
      }
      const coords = projectScreenToLngLat(event.clientX, event.clientY);
      if (!coords) {
        setCursorInfo(null);
        return;
      }
      setCursorInfo({
        x: event.clientX,
        y: event.clientY,
        label: formatCursorCoords(coords[0], coords[1]),
      });
    };
    const handleLeave = () => setCursorInfo(null);
    window.addEventListener('mousemove', handleMove, { passive: true });
    window.addEventListener('mouseleave', handleLeave, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseleave', handleLeave);
    };
  }, [visible, isMobile, projectScreenToLngLat]);

  useEffect(() => {
    if (!visible) {
      setAboutOpen(false);
    }
  }, [visible]);

  useEffect(() => {
    if (!aboutOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAboutOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [aboutOpen]);

  const quickTrips = trips.slice(0, 2);

  return (
    <section
      className={`${styles.overlay} ${visible ? '' : styles.overlayHidden}`}
      aria-label="旅行手账档案馆封面"
      aria-hidden={!visible}
      data-testid="globe-cover-overlay"
    >
      <div className={styles.topScrim} aria-hidden="true" />
      <div className={styles.bottomScrim} aria-hidden="true" />

      <nav className={styles.nav} aria-label="封面快捷导航">
        <div className={styles.brand}>
          <span className={styles.brandDot} aria-hidden="true" />
          <span>旅行手账档案馆</span>
        </div>

        <div className={styles.navLinks}>
          <button
            type="button"
            className={styles.navBtn}
            onClick={() => onEnterArchive(null)}
          >
            探索地球
          </button>
          {quickTrips.map((trip, index) => (
            <button
              key={trip.id}
              type="button"
              className={`${styles.navBtn} ${
                index > 0 ? styles.hideOnMobile : ''
              }`}
              onClick={() => onEnterArchive(trip.id)}
            >
              {trip.title}
            </button>
          ))}
          <button
            type="button"
            className={styles.navBtn}
            onClick={() => setAboutOpen((prev) => !prev)}
          >
            关于
          </button>
        </div>
      </nav>

      <div className={styles.editorial}>
        <div className={styles.eyebrow}>
          <span>TRAVEL JOURNAL ARCHIVE</span>
        </div>
        <h1 className={styles.title}>行迹与坐标的档案馆</h1>
        <p className={styles.desc}>
          每一段旅程都有它的经纬度与光影。旋转这颗实时卫星地球，展开每一处地点档案、相纸挂卡与旅行手记。
        </p>

        <div className={styles.ctaRow}>
          <button
            type="button"
            className={styles.enterBtn}
            onClick={() => onEnterArchive(null)}
            data-testid="enter-archive-btn"
          >
            <span>进入档案馆</span>
            <span className={styles.enterArrow} aria-hidden="true">
              →
            </span>
          </button>
          {locationCount > 0 || journalCount > 0 ? (
            <span className={styles.statMeta}>
              {trips.length} 条旅程 · {locationCount} 处坐标 · {journalCount} 篇手记
            </span>
          ) : null}
        </div>
      </div>

      <div className={styles.footerHint}>
        <span className={styles.hintPulse} aria-hidden="true" />
        <span>拖拽旋转地球 · 点击地球任意坐标或「进入档案馆」探索</span>
      </div>

      {visible && cursorInfo ? (
        <div
          className={styles.cursorReticle}
          style={{
            transform: `translate3d(${cursorInfo.x}px, ${cursorInfo.y}px, 0)`,
          }}
          aria-hidden="true"
        >
          <span className={styles.cursorRing} />
          <span className={styles.cursorCoordTag}>{cursorInfo.label}</span>
        </div>
      ) : null}

      {aboutOpen && visible ? (
        <div
          className={styles.aboutModal}
          role="dialog"
          aria-label="关于本档案馆"
        >
          <div className={styles.aboutHeader}>
            <span className={styles.aboutTitle}>关于本档案馆</span>
            <button
              type="button"
              className={styles.aboutClose}
              aria-label="关闭关于"
              onClick={() => setAboutOpen(false)}
            >
              ×
            </button>
          </div>
          <p className={styles.aboutBody}>
            以单实例 MapLibre GL JS 3D 卫星地球作为空间索引，收纳旅途中真实拍下的相纸挂卡与暖纸手记。封面即可自由旋转地球，点击进入后可按关键词、年份与特殊记忆探索全部馆藏。
          </p>
          <div className={styles.aboutFooter}>
            <span>
              {trips.length} 条旅程 · {locationCount} 处地点 · {journalCount} 篇手记
            </span>
            <button
              type="button"
              className={styles.aboutEnterLink}
              onClick={() => onEnterArchive(null)}
            >
              立即进入 →
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
