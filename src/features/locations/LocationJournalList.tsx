import type { PublicJournalSummary } from '../../types/domain';
import styles from './LocationJournalList.module.css';

interface LocationJournalListProps {
  journals: readonly PublicJournalSummary[];
  loading: boolean;
  onOpenJournal: (journal: PublicJournalSummary) => void;
}

/** 地点档案抽屉下半区：按 travel_date DESC 展示该地点关联的已发布手记列表 */
export function LocationJournalList({
  journals,
  loading,
  onOpenJournal,
}: LocationJournalListProps) {
  if (loading) {
    return <div className={styles.empty}>正在整理该地点收录的旅行手记…</div>;
  }

  if (journals.length === 0) {
    return <div className={styles.empty}>该地点暂未收录已发布手记。</div>;
  }

  return (
    <div className={styles.list}>
      {journals.map((journal) => {
        const isSpecial = journal.nodeType === 'special';
        return (
          <button
            key={journal.id}
            type="button"
            className={`${styles.card} ${isSpecial ? styles.cardSpecial : ''}`}
            onClick={() => onOpenJournal(journal)}
          >
            <img
              className={styles.thumb}
              src={journal.coverThumbUrl}
              alt={journal.title}
              loading="lazy"
              decoding="async"
            />
            <div className={styles.body}>
              <div className={styles.metaRow}>
                <span className={styles.date}>{journal.travelDate}</span>
                {isSpecial ? (
                  <span className={styles.specialMark}>★ 特殊记忆</span>
                ) : null}
              </div>
              <h3 className={styles.title}>{journal.title}</h3>
              {journal.excerpt ? (
                <p className={styles.excerpt}>{journal.excerpt}</p>
              ) : null}
              <div className={styles.footer}>
                <span>{journal.displayAuthorLabel ?? ''}</span>
                <span className={styles.readCue}>阅读手记 →</span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
