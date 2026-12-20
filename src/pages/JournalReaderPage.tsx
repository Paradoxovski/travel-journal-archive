import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { StampBadge } from '../components/StampBadge';
import { archiveRepository } from '../lib/archive';
import { useBrowsingStore } from '../stores/useBrowsingStore';
import type { PublicJournalDetail } from '../types/domain';
import { resolveDirectReturnLocationId } from '../types/snapshot';
import styles from './JournalReaderPage.module.css';

/**
 * 全屏纸感手记阅读页（阶段 0 快照往返闭环验证）
 * - 支持从地图/目录带快照进入，也支持通过 URL 直链刷新访问
 * - 点击「返回地图」时：有有效快照直接还原现场；无快照严格按三级回退定位
 */
export function JournalReaderPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [journal, setJournal] = useState<PublicJournalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const isGlobe = useBrowsingStore((s) => s.isGlobe);
  const peekValidSnapshot = useBrowsingStore((s) => s.peekValidSnapshot);
  const setPendingFallbackLocationId = useBrowsingStore(
    (s) => s.setPendingFallbackLocationId
  );

  useEffect(() => {
    if (!slug) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setNotFound(false);

    archiveRepository
      .getPublishedJournalBySlug(slug)
      .then((detail) => {
        if (cancelled) {
          return;
        }
        if (!detail) {
          setJournal(null);
          setNotFound(true);
        } else {
          setJournal(detail);
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setJournal(null);
          setNotFound(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  const handleBackToMap = () => {
    const validSnapshot = peekValidSnapshot();
    if (!validSnapshot && journal) {
      // 无有效快照（直链访问或快照损坏）时执行三级回退：主地点 → 首个关联地点 → 全球视角
      const fallbackLocationId = resolveDirectReturnLocationId(journal.locations);
      setPendingFallbackLocationId(fallbackLocationId);
    }
    navigate('/');
  };

  const validSnapshot = peekValidSnapshot();
  const backLabel = validSnapshot
    ? validSnapshot.isGlobe
      ? '返回 3D 地球'
      : '返回 2D 平面地图'
    : isGlobe
      ? '返回地图'
      : '返回平面地图';

  const primaryLocation = journal?.locations[0] ?? null;

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <button type="button" className={styles.backBtn} onClick={handleBackToMap}>
          <span aria-hidden="true">←</span>
          <span>{backLabel}</span>
        </button>
        <span className={styles.topbarTitle}>{journal?.title ?? '旅行手记'}</span>
        <span className={styles.topbarSpacer} aria-hidden="true" />
      </header>

      <div className={styles.scrollArea}>
        {loading ? (
          <div className={styles.notice}>正在展开手记档案…</div>
        ) : notFound || !journal ? (
          <div className={styles.notice}>
            <p>未找到对应的已发布手记，或该内容仍处于草稿状态。</p>
            <button
              type="button"
              className={styles.backBtn}
              onClick={() => navigate('/')}
            >
              返回首页
            </button>
          </div>
        ) : (
          <article className={styles.article}>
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
              <div className={styles.authorRow}>
                记录者：{journal.displayAuthorLabel}
              </div>
            ) : null}

            {journal.subtitle ? (
              <p className={styles.subtitle}>{journal.subtitle}</p>
            ) : null}

            <div className={styles.blocks}>
              {journal.blocks.map((block) => {
                switch (block.blockType) {
                  case 'heading':
                    return block.payload.level === 2 ? (
                      <h2 key={block.id} className={styles.heading2}>
                        {block.payload.text}
                      </h2>
                    ) : (
                      <h3 key={block.id} className={styles.heading3}>
                        {block.payload.text}
                      </h3>
                    );
                  case 'text':
                    return (
                      <p key={block.id} className={styles.paragraph}>
                        {block.payload.content}
                      </p>
                    );
                  case 'image':
                    return (
                      <figure key={block.id} className={styles.figure}>
                        <img
                          className={styles.figureImg}
                          src={block.payload.url}
                          alt={block.payload.caption ?? journal.title}
                        />
                        {block.payload.caption ? (
                          <figcaption className={styles.caption}>
                            {block.payload.caption}
                          </figcaption>
                        ) : null}
                      </figure>
                    );
                  case 'dual_image':
                    return (
                      <div key={block.id} className={styles.dualGrid}>
                        {block.payload.items.map((item) => (
                          <figure key={item.mediaId} className={styles.figure}>
                            <img
                              className={styles.figureImg}
                              src={item.url}
                              alt={item.caption ?? journal.title}
                            />
                            {item.caption ? (
                              <figcaption className={styles.caption}>
                                {item.caption}
                              </figcaption>
                            ) : null}
                          </figure>
                        ))}
                      </div>
                    );
                }
              })}
            </div>
          </article>
        )}
      </div>
    </main>
  );
}
