import { StampBadge } from '../../components/StampBadge';
import type { PublicJournalDetail } from '../../types/domain';
import styles from './JournalMetaHeader.module.css';

export interface JournalMetaHeaderProps {
  journal: PublicJournalDetail;
}

/**
 * 纸感手记阅读页头部元信息（地点、日期、旅程、邮戳、署名、副标题）
 */
export function JournalMetaHeader({ journal }: JournalMetaHeaderProps) {
  const primaryLocation = journal.locations[0] ?? null;

  return (
    <header className={styles.metaHeader}>
      <div className={styles.metaRow}>
        <div className={styles.metaLeft}>
          {primaryLocation ? (
            <span>
              {primaryLocation.country} · {primaryLocation.name}
            </span>
          ) : null}
          <span>· {journal.travelDate}</span>
          {journal.tripTitle ? <span>· {journal.tripTitle}</span> : null}
        </div>
        <div className={styles.metaLeft}>
          {journal.nodeType === 'special' ? (
            <StampBadge label="★ 特殊记忆手记" variant="special" />
          ) : (
            <StampBadge label="旅行手记" variant="normal" />
          )}
          {primaryLocation?.stampCode ? (
            <StampBadge label={primaryLocation.stampCode} variant="stamp" />
          ) : null}
        </div>
      </div>

      <h1 className={styles.title}>{journal.title}</h1>

      {journal.displayAuthorLabel ? (
        <div className={styles.authorRow}>记录者：{journal.displayAuthorLabel}</div>
      ) : null}

      {journal.subtitle ? <p className={styles.subtitle}>{journal.subtitle}</p> : null}
    </header>
  );
}
