import { useMemo } from 'react';
import type { PublicJournalDetail, PublicJournalSummary } from '../../types/domain';
import type { JournalExpandSourceRect } from '../../stores/useTransitionStore';
import { BlockRenderer } from '../journals/BlockRenderer';
import { JournalCommentsSection } from '../engagement/JournalCommentsSection';
import { useMediaLikes } from '../engagement/useMediaLikes';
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
  /** 保留内联全文的同时，提供进入独立全屏阅读页的入口。 */
  onOpenFullScreen?: (
    journal: PublicJournalSummary,
    sourceRect: JournalExpandSourceRect
  ) => void;
}

/**
 * 地点档案面板内的手记全文信息流。
 * 不再呈现「关联手记卡片 → 再打开阅读页」的二级跳转：摘要列表加载完成后，
 * 逐篇并行读取完整正文，直接在面板内复用公开端 BlockRenderer 展示图片与文字。
 */
export function LocationJournalList({
  entries,
  loading,
  onOpenFullScreen,
}: LocationJournalListProps) {
  const imageIds = useMemo(
    () =>
      entries.flatMap((entry) => {
        if (!entry.detail) return [];
        return entry.detail.blocks.flatMap((block) => {
          if (block.blockType === 'image') return [block.payload.mediaId];
          if (block.blockType === 'dual_image') {
            return block.payload.items.map((item) => item.mediaId);
          }
          return [];
        });
      }),
    [entries]
  );
  const mediaLikes = useMediaLikes(imageIds);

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
      {mediaLikes.error ? (
        <div className={styles.detailError} role="alert">{mediaLikes.error}</div>
      ) : null}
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
                <div className={styles.metaInfo}>
                  <span className={styles.date}>
                    {detail?.travelDate ?? summary.travelDate}
                  </span>
                  {isSpecial ? (
                    <span className={styles.specialMark}>★ 特殊记忆</span>
                  ) : null}
                </div>
                {onOpenFullScreen ? (
                  <button
                    type="button"
                    className={styles.openFullscreenBtn}
                    aria-label={`全屏阅读《${title}》`}
                    data-testid="open-journal-fullscreen"
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      onOpenFullScreen(summary, {
                        left: rect.left,
                        top: rect.top,
                        width: rect.width,
                        height: rect.height,
                        borderRadius: Math.min(14, rect.height / 2),
                      });
                    }}
                  >
                    全屏阅读 <span aria-hidden="true">↗</span>
                  </button>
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
                  likeStates={mediaLikes.states}
                  likePendingIds={mediaLikes.pendingIds}
                  onToggleLike={(mediaId) => {
                    void mediaLikes.toggleLike(mediaId);
                  }}
                />
                <JournalCommentsSection journalId={detail.id} />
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
