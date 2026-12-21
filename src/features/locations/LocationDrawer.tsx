import { useEffect, useState, type RefObject } from 'react';
import { PaperDrawerShell } from '../../components/PaperDrawerShell';
import { StampBadge } from '../../components/StampBadge';
import { archiveRepository } from '../../lib/archive';
import type { JournalExpandSourceRect } from '../../stores/useTransitionStore';
import type {
  LocationMapCard,
  PublicJournalSummary,
} from '../../types/domain';
import { LocationJournalList } from './LocationJournalList';
import styles from './LocationDrawer.module.css';

interface LocationDrawerProps {
  open: boolean;
  location: LocationMapCard | null;
  isMobile: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  shellRef?: RefObject<HTMLElement | null>;
  fixed?: boolean;
  /** 存在动态旅行画廊时显示克制的「← 返回旅图画廊」入口 */
  showBackToGallery?: boolean;
  /** 专职返回旅图画廊回调（确保同时展开旅图橱窗并关闭介绍栏） */
  onBackToGallery?: () => void;
  onClose: () => void;
  onOpenJournal: (
    journal: PublicJournalSummary,
    sourceRect?: JournalExpandSourceRect
  ) => void;
}

function formatWgs84(lng: number, lat: number): string {
  const latLabel = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}`;
  const lngLabel = `${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'W'}`;
  return `${latLabel} · ${lngLabel}`;
}

/**
 * 右侧浅象牙画廊式地点档案窗口（正常态 / 独立展宽放大态 / 点击手记全屏扩张转场）
 * - 继承 V3.1.7 全出血摄影 Hero，衔接浅暖画廊纸面正文，与左侧深空烟灰玻璃菜单形成清晰反差
 * - 放大态自动将下方关联手记切换为双列杂志卡片流
 */
export function LocationDrawer({
  open,
  location,
  isMobile,
  expanded = false,
  onToggleExpand,
  shellRef,
  fixed = false,
  showBackToGallery = false,
  onBackToGallery,
  onClose,
  onOpenJournal,
}: LocationDrawerProps) {
  const [journals, setJournals] = useState<PublicJournalSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !location) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    archiveRepository
      .listPublishedJournalsByLocation(location.id)
      .then((items) => {
        if (!cancelled) {
          setJournals(items);
          setLoading(false);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setJournals([]);
          setLoading(false);
          setErrorMsg(
            error instanceof Error ? error.message : '加载该地点手记列表失败'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, location]);

  const regionText = location
    ? [location.country, location.region].filter(Boolean).join(' · ')
    : '';

  const handleOpenJournalFromDrawer = (journal: PublicJournalSummary) => {
    const el = shellRef?.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      onOpenJournal(journal, {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        borderRadius: isMobile ? 24 : 20,
      });
    } else {
      onOpenJournal(journal);
    }
  };

  return (
    <PaperDrawerShell
      open={Boolean(open && location)}
      isMobile={isMobile}
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      shellRef={shellRef}
      fixed={fixed}
      ariaLabel={location ? `${location.name}地点档案` : '地点档案'}
      onClose={onClose}
    >
      {location ? (
        <div className={styles.drawerContent}>
          <div className={styles.topShowcase}>
            <div
              className={`${styles.heroWrap} ${
                expanded ? styles.heroExpanded : ''
              }`}
            >
              <img
                className={styles.heroImg}
                src={location.resolvedStorageUrl || '/fallback-cover.svg'}
                alt={`${location.name}代表照片`}
                decoding="async"
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.src.endsWith('/fallback-cover.svg')) {
                    img.src = '/fallback-cover.svg';
                  }
                }}
              />
              <div className={styles.heroFade} aria-hidden="true" />
              {showBackToGallery ? (
                <button
                  type="button"
                  className={styles.backToGalleryBtn}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onBackToGallery) {
                      onBackToGallery();
                    } else {
                      onClose();
                    }
                  }}
                  data-testid="back-to-gallery-btn"
                >
                  ← 返回旅图画廊
                </button>
              ) : null}
              <div className={styles.heroTextWrap}>
                <div className={styles.heroCoord}>
                  {formatWgs84(location.lng, location.lat)}
                </div>
                <h2 className={styles.heroTitle}>{location.name}</h2>
              </div>
            </div>

            <section className={styles.profileSection} aria-label="地点基本档案">
              <div className={styles.profileWideHeading}>
                <div className={styles.profileWideCoord}>
                  {formatWgs84(location.lng, location.lat)}
                </div>
                <h2 className={styles.profileWideTitle}>{location.name}</h2>
              </div>
              <div className={styles.badgeRow}>
                {regionText ? (
                  <span className={styles.regionPill}>{regionText}</span>
                ) : null}
                {location.hasSpecialJournal ? (
                  <StampBadge label="★ 含特殊记忆" variant="special" />
                ) : (
                  <StampBadge label="地点档案" variant="normal" />
                )}
                {location.stampCode ? (
                  <StampBadge label={location.stampCode} variant="stamp" />
                ) : null}
              </div>

              {location.description ? (
                <p className={styles.description}>{location.description}</p>
              ) : null}
            </section>
          </div>

          <div className={styles.body}>
            <section aria-label="收录旅行手记">
              <div className={styles.journalsHeader}>
                <span className={styles.sectionLabel}>
                  关联手记 · 点击展开全文
                </span>
                <span className={styles.journalCount}>
                  {location.publishedJournalCount} 篇
                </span>
              </div>

              {errorMsg ? (
                <div className={styles.errorBox}>{errorMsg}</div>
              ) : (
                <LocationJournalList
                  journals={journals}
                  loading={loading}
                  expanded={!isMobile && expanded}
                  onOpenJournal={handleOpenJournalFromDrawer}
                />
              )}
            </section>
          </div>
        </div>
      ) : null}
    </PaperDrawerShell>
  );
}
