import { useEffect, useState } from 'react';
import type { TripWithStops } from '../../types/domain';
import styles from './GlobeCoverOverlay.module.css';

export interface GlobeCoverOverlayProps {
  visible: boolean;
  trips: readonly TripWithStops[];
  locationCount: number;
  journalCount: number;
  onEnterArchive: (targetTripId?: string | null) => void;
}

/**
 * 共享单实例 3D 地球的 Editorial 封面叠加层
 * - 主容器 pointer-events: none，用户可在封面阶段直接拖拽旋转底部真实 3D 地球
 * - 进入档案馆后仅执行平滑退场过渡，绝不销毁或重建 MapLibre 实例
 */
export function GlobeCoverOverlay({
  visible,
  trips,
  locationCount,
  journalCount,
  onEnterArchive,
}: GlobeCoverOverlayProps) {
  const [aboutOpen, setAboutOpen] = useState(false);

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
        <span>拖拽旋转地球 · 点击「进入档案馆」探索全部档案</span>
      </div>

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
