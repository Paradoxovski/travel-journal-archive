import { useEffect, useState } from 'react';
import { PaperDrawerShell } from '../../components/PaperDrawerShell';
import { StampBadge } from '../../components/StampBadge';
import { archiveRepository } from '../../lib/archive';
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
  fixed?: boolean;
  onClose: () => void;
  onOpenJournal: (journal: PublicJournalSummary) => void;
}

function formatWgs84(lng: number, lat: number): string {
  const latLabel = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}`;
  const lngLabel = `${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'W'}`;
  return `${latLabel}, ${lngLabel}`;
}

/**
 * 双区暖纸地点档案抽屉（与 3D 地球、无 WebGL 档案目录共同复用）
 * - 上半区：地点档案（代表图、邮戳、地区、WGS-84 坐标与简介）
 * - 下半区：该地点收录的多篇已发布手记列表
 */
export function LocationDrawer({
  open,
  location,
  isMobile,
  fixed = false,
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

  return (
    <PaperDrawerShell
      open={Boolean(open && location)}
      isMobile={isMobile}
      fixed={fixed}
      ariaLabel={location ? `${location.name}地点档案` : '地点档案'}
      onClose={onClose}
    >
      {location ? (
        <>
          <section className={styles.profileSection} aria-label="地点基本档案">
            <div className={styles.badgeRow}>
              {location.hasSpecialJournal ? (
                <StampBadge label="★ 含特殊记忆" variant="special" />
              ) : (
                <StampBadge label="地点档案" variant="normal" />
              )}
              {location.stampCode ? (
                <StampBadge label={location.stampCode} variant="stamp" />
              ) : null}
            </div>

            <div className={styles.coverWrap}>
              <img
                className={styles.coverImg}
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
              <span className={styles.coordsTag}>
                {formatWgs84(location.lng, location.lat)}
              </span>
            </div>

            <div className={styles.regionMeta}>{regionText}</div>
            <h2 className={styles.locationTitle}>{location.name}</h2>
            {location.description ? (
              <p className={styles.description}>{location.description}</p>
            ) : null}
          </section>

          <section aria-label="收录旅行手记">
            <div className={styles.journalsHeader}>
              <span className={styles.sectionLabel}>收录手记 · Journals</span>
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
                onOpenJournal={onOpenJournal}
              />
            )}
          </section>
        </>
      ) : null}
    </PaperDrawerShell>
  );
}
