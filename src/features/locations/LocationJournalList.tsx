import type { PublicJournalDetail, PublicJournalSummary } from '../../types/domain';
import { BlockRenderer } from '../journals/BlockRenderer';
import styles from './LocationJournalList.module.css';

export interface LocationJournalEntry {
  summary: PublicJournalSummary;
  detail: PublicJournalDetail | null;
  pending: boolean;
  error: string | null;
}

interface LocationJournalListProps {
  entries: readonly LocationJournalEntry[];
  loading: boolean;
}

/**
 * 地点档案面板内的手记全文信息流。
 * 不再呈现「关联手记卡片 → 再打开阅读页」的二级跳转：摘要列表加载完成后，
 * 逐篇并行读取完整正文，直接在面板内复用公开端 BlockRenderer 展示图片与文字。
 */
export function LocationJournalList({
  entries,
  loading,
}: LocationJournalListProps) {
  if (loading) {
    return (
      <div className={styles.empty} role="status">
        正在整理该地点收录的旅行手记…
      </div>
    );
  }

  if (entries.length === 0) {
    return <div className={styles.empty}>该地点暂未收录已发布手记。</div>;
  }

  return (
    <div
      className={styles.feed}
      data-testid="location-journal-list"
      data-layout="inline-fulltext"
    >
      {entries.map(({ summary, detail, pending, error }) => {
        const isSpecial = summary.nodeType === 'special';
        const title = detail?.title ?? summary.title;
        const subtitle = detail?.subtitle ?? summary.subtitle;
        const authorLabel = detail?.displayAuthorLabel ?? summary.displayAuthorLabel;
        const coverUrl = detail?.coverStorageUrl ?? '';
        const showCover = Boolean(
          coverUrl.trim() && !coverUrl.endsWith('/fallback-cover.svg')
        );

        return (
          <article
            key={summary.id}
            className={`${styles.article} ${isSpecial ? styles.articleSpecial : ''}`}
            data-testid="location-journal-article"
            data-journal-slug={summary.slug}
            aria-label={`${title} 全文`}
            aria-busy={pending}
          >
            <header className={styles.articleHeader}>
              <div className={styles.metaRow}>
                <span className={styles.date}>{detail?.travelDate ?? summary.travelDate}</span>
                {isSpecial ? (
                  <span className={styles.specialMark}>★ 特殊记忆</span>
                ) : null}
              </div>
              <h3 className={styles.title}>{title}</h3>
              {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
              {authorLabel ? (
                <div className={styles.author}>记录者：{authorLabel}</div>
              ) : null}
            </header>

            {showCover ? (
              <img
                className={styles.cover}
                src={coverUrl}
                alt={title}
                loading="lazy"
                decoding="async"
                onError={(event) => {
                  const img = event.currentTarget;
                  if (!img.src.endsWith('/fallback-cover.svg')) {
                    img.src = '/fallback-cover.svg';
                  }
                }}
              />
            ) : null}

            {pending ? (
              <div className={styles.detailPending} role="status">
                正在展开手记全文与图片…
              </div>
            ) : error ? (
              <div className={styles.detailError} role="alert">
                {error}
              </div>
            ) : detail ? (
              <div className={styles.articleBody}>
                <BlockRenderer
                  blocks={detail.blocks}
                  journalTitle={detail.title}
                  enableLightbox
                />
              </div>
            ) : (
              <div className={styles.detailError}>这篇手记暂无可展示的正文内容。</div>
            )}
          </article>
        );
      })}
    </div>
  );
}
