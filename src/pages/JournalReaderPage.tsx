import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FlashbackOverlay } from '../features/flashback/FlashbackOverlay';
import { hasPlayableFlashback } from '../features/flashback/flashbackTiming';
import { PublicAccountDock } from '../features/account/PublicAccountDock';
import { JournalCommentsSection } from '../features/engagement/JournalCommentsSection';
import { useMediaLikes } from '../features/engagement/useMediaLikes';
import { BlockRenderer } from '../features/journals/BlockRenderer';
import { JournalMetaHeader } from '../features/journals/JournalMetaHeader';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { archiveRepository } from '../lib/archive';
import { useBrowsingStore } from '../stores/useBrowsingStore';
import type { PublicJournalDetail } from '../types/domain';
import { resolveDirectReturnLocationId } from '../types/snapshot';
import styles from './JournalReaderPage.module.css';

/**
 * 全屏纸感手记阅读页（Phase 4：集成 Special Journal 闪回播放器、重播入口与阅读进度细线）
 * - 进入 node_type === 'special' 且 flashback_config.items 非空的手记时自动触发闪回（遵守 prefers-reduced-motion）
 * - 若配置为空、图片失效或按 Esc 跳过，立即无阻塞进入正文阅读
 * - 点击「返回地图」时：有有效快照直接还原现场；无快照严格按三级回退定位
 */
export function JournalReaderPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const [journal, setJournal] = useState<PublicJournalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [flashbackOpen, setFlashbackOpen] = useState(false);
  const [flashbackKey, setFlashbackKey] = useState(0);
  const [readProgress, setReadProgress] = useState(0);
  const [showTopbarTitle, setShowTopbarTitle] = useState(false);
  const journalImageIds = useMemo(() => {
    if (!journal) return [];
    const ids: string[] = [];
    for (const block of journal.blocks) {
      if (block.blockType === 'image') ids.push(block.payload.mediaId);
      else if (block.blockType === 'dual_image') {
        ids.push(...block.payload.items.map((item) => item.mediaId));
      }
    }
    return ids.filter(Boolean);
  }, [journal]);
  const mediaLikes = useMediaLikes(journalImageIds);

  const isGlobe = useBrowsingStore((s) => s.isGlobe);
  const peekValidSnapshot = useBrowsingStore((s) => s.peekValidSnapshot);
  const setPendingFallbackLocationId = useBrowsingStore(
    (s) => s.setPendingFallbackLocationId
  );

  useEffect(() => {
    if (!slug) {
      setJournal(null);
      setErrorMsg(null);
      setNotFound(true);
      setFlashbackOpen(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setErrorMsg(null);
    setFlashbackOpen(false);
    setReadProgress(0);
    setShowTopbarTitle(false);

    archiveRepository
      .getPublishedJournalBySlug(slug)
      .then((detail) => {
        if (cancelled) {
          return;
        }
        if (!detail) {
          setJournal(null);
          setNotFound(true);
          setFlashbackOpen(false);
        } else {
          setJournal(detail);
          // 严格遵守 V1.1.1：仅 special 且配置非空且非减弱动态模式时自动启动闪回
          const shouldAutoPlay =
            !reducedMotion &&
            hasPlayableFlashback(detail.nodeType, detail.flashbackConfig);
          setFlashbackOpen(shouldAutoPlay);
          if (shouldAutoPlay) {
            setFlashbackKey((k) => k + 1);
          }
        }
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setJournal(null);
          setNotFound(false);
          setFlashbackOpen(false);
          setErrorMsg(
            error instanceof Error
              ? error.message
              : '读取公开手记失败，请稍后重试。'
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // 刻意不将 reducedMotion 放入依赖，避免系统设置变更时重新请求接口或重放闪回
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, reloadTick]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    setShowTopbarTitle(el.scrollTop > 110);
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) {
      setReadProgress(100);
      return;
    }
    setReadProgress(Math.min(100, Math.max(0, (el.scrollTop / maxScroll) * 100)));
  }, []);

  const handleRetry = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  const handleBackToMap = () => {
    const validSnapshot = peekValidSnapshot();
    if (!validSnapshot && journal) {
      // 无有效快照（直链访问或快照损坏）时执行三级回退：主地点 → 首个关联地点 → 全球视角
      const fallbackLocationId = resolveDirectReturnLocationId(journal.locations);
      setPendingFallbackLocationId(fallbackLocationId);
    }
    navigate('/');
  };

  const handleReplayFlashback = useCallback(() => {
    setFlashbackKey((k) => k + 1);
    setFlashbackOpen(true);
  }, []);

  const canReplayFlashback = Boolean(
    journal && hasPlayableFlashback(journal.nodeType, journal.flashbackConfig)
  );

  const primaryLocation = journal?.locations[0] ?? null;
  const locationLabel = primaryLocation
    ? [primaryLocation.country, primaryLocation.name].filter(Boolean).join(' · ')
    : null;

  const validSnapshot = peekValidSnapshot();
  const backLabel = validSnapshot
    ? validSnapshot.isGlobe
      ? '返回 3D 地球'
      : '返回 2D 平面地图'
    : isGlobe
      ? '返回地图'
      : '返回平面地图';

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <button type="button" className={styles.backBtn} onClick={handleBackToMap}>
          <span aria-hidden="true">←</span>
          <span>{backLabel}</span>
        </button>
        <span
          className={`${styles.topbarTitle} ${
            showTopbarTitle || !journal ? styles.topbarTitleVisible : ''
          }`}
        >
          {journal?.title ?? '旅行手记'}
        </span>
        <div className={styles.topbarRight}>
          {canReplayFlashback ? (
            <button
              type="button"
              className={styles.replayBtn}
              onClick={handleReplayFlashback}
            >
              ✦ 重播闪回
            </button>
          ) : null}
          <PublicAccountDock variant="inline" />
        </div>
        <div
          className={styles.progressBar}
          style={{ width: `${readProgress}%` }}
          aria-hidden="true"
        />
      </header>

      <div ref={scrollRef} className={styles.scrollArea} onScroll={handleScroll}>
        {loading ? (
          <div className={styles.notice}>正在展开手记档案…</div>
        ) : errorMsg ? (
          <div className={styles.notice} role="alert">
            <p>{errorMsg}</p>
            <div className={styles.noticeActions}>
              <button type="button" className={styles.backBtn} onClick={handleRetry}>
                重新加载
              </button>
              <button
                type="button"
                className={styles.backBtn}
                onClick={() => navigate('/')}
              >
                返回首页
              </button>
            </div>
          </div>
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
            <JournalMetaHeader journal={journal} />
            <BlockRenderer
              blocks={journal.blocks}
              journalTitle={journal.title}
              enableLightbox
              likeStates={mediaLikes.states}
              likePendingIds={mediaLikes.pendingIds}
              onToggleLike={(mediaId) => {
                void mediaLikes.toggleLike(mediaId);
              }}
            />
            {mediaLikes.error ? (
              <div className={styles.likeNotice} role="status">
                {mediaLikes.error}
              </div>
            ) : null}
            <JournalCommentsSection journalId={journal.id} />
          </article>
        )}
      </div>

      {flashbackOpen && journal ? (
        <FlashbackOverlay
          key={`fb-${journal.id}-${flashbackKey}`}
          title={journal.title}
          travelDate={journal.travelDate}
          locationLabel={locationLabel}
          config={journal.flashbackConfig}
          reducedMotion={reducedMotion}
          onComplete={() => setFlashbackOpen(false)}
        />
      ) : null}
    </main>
  );
}
