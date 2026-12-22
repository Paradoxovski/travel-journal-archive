import { useEffect, useState, type RefObject } from 'react';
import { PaperDrawerShell } from '../../components/PaperDrawerShell';
import { StampBadge } from '../../components/StampBadge';
import { archiveRepository } from '../../lib/archive';
import type {
  LocationMapCard,
  PublicJournalSummary,
} from '../../types/domain';
import type { JournalExpandSourceRect } from '../../stores/useTransitionStore';
import {
  LocationJournalList,
  type LocationJournalEntry,
} from './LocationJournalList';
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
  /** 内联全文旁的独立全屏阅读入口；复用地图页快照与扩张转场 */
  onOpenJournal?: (
    journal: PublicJournalSummary,
    sourceRect?: JournalExpandSourceRect
  ) => void;
  onClose: () => void;
}

function formatWgs84(lng: number, lat: number): string {
  const latLabel = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}`;
  const lngLabel = `${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'W'}`;
  return `${latLabel} · ${lngLabel}`;
}

/**
 * 右侧浅象牙画廊式地点档案窗口（正常态 / 独立展宽放大态，内嵌完整手记图文）
 * - 继承 V3.1.7 全出血摄影 Hero，衔接浅暖画廊纸面正文，与左侧深空烟灰玻璃菜单形成清晰反差
 * - 下方先铺开该地点关联手记的完整图文内容（复用公开端 BlockRenderer）；
 *   每篇仍保留独立“全屏阅读”入口，内联阅读与全屏阅读二选一、互不冲突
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
  onOpenJournal,
  onClose,
}: LocationDrawerProps) {
  const [journalEntries, setJournalEntries] = useState<LocationJournalEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !location) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setJournalEntries([]);

    archiveRepository
      .listPublishedJournalsByLocation(location.id)
      .then((items) => {
        if (cancelled) {
          return;
        }
        setJournalEntries(
          items.map((summary) => ({
            summary,
            detail: null,
            pending: true,
            error: null,
          }))
        );
        setLoading(false);

        // 摘要先到即先铺开文章骨架；每篇正文独立请求、独立回填，单篇失败不影响其他手记。
        items.forEach((summary, index) => {
          archiveRepository
            .getPublishedJournalBySlug(summary.slug)
            .then((detail) => {
              if (cancelled) {
                return;
              }
              setJournalEntries((prev) =>
                prev.map((entry, entryIndex) =>
                  entryIndex === index
                    ? {
                        ...entry,
                        detail,
                        pending: false,
                        error: detail ? null : '这篇手记当前不可访问或尚未发布。',
                      }
                    : entry
                )
              );
            })
            .catch((detailError: unknown) => {
              if (cancelled) {
                return;
              }
              setJournalEntries((prev) =>
                prev.map((entry, entryIndex) =>
                  entryIndex === index
                    ? {
                        ...entry,
                        detail: null,
                        pending: false,
                        error:
                          detailError instanceof Error
                            ? `正文加载失败：${detailError.message}`
                            : '手记正文加载失败',
                      }
                    : entry
                )
              );
            });
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setJournalEntries([]);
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
                  地点手记 · 完整图文
                </span>
                <span className={styles.journalCount}>
                  {location.publishedJournalCount} 篇
                </span>
              </div>

              {errorMsg ? (
                <div className={styles.errorBox}>{errorMsg}</div>
              ) : (
                <LocationJournalList
                  entries={journalEntries}
                  loading={loading}
                  onOpenFullScreen={onOpenJournal}
                />
              )}
            </section>
          </div>
        </div>
      ) : null}
    </PaperDrawerShell>
  );
}
