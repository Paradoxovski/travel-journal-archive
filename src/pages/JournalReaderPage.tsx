import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BlockRenderer } from '../features/journals/BlockRenderer';
import { JournalMetaHeader } from '../features/journals/JournalMetaHeader';
import { archiveRepository } from '../lib/archive';
import { useBrowsingStore } from '../stores/useBrowsingStore';
import type { PublicJournalDetail } from '../types/domain';
import { resolveDirectReturnLocationId } from '../types/snapshot';
import styles from './JournalReaderPage.module.css';

/**
 * 全屏纸感手记阅读页（阶段 1 真实数据接入与可复用正文渲染器）
 * - 支持从地图/目录带快照进入，也支持通过 URL 直链刷新访问
 * - 区分「未找到/草稿不可见」与「网络/配置读取失败（可重试）」
 * - 点击「返回地图」时：有有效快照直接还原现场；无快照严格按三级回退定位
 */
export function JournalReaderPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [journal, setJournal] = useState<PublicJournalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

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
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setErrorMsg(null);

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
      .catch((error: unknown) => {
        if (!cancelled) {
          setJournal(null);
          setNotFound(false);
          setErrorMsg(
            error instanceof Error ? error.message : '读取公开手记失败，请稍后重试。'
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [slug, reloadTick]);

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
        <span className={styles.topbarTitle}>{journal?.title ?? '旅行手记'}</span>
        <span className={styles.topbarSpacer} aria-hidden="true" />
      </header>

      <div className={styles.scrollArea}>
        {loading ? (
          <div className={styles.notice}>正在展开手记档案…</div>
        ) : errorMsg ? (
          <div className={styles.notice} role="alert">
            <p>{errorMsg}</p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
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
            <BlockRenderer blocks={journal.blocks} journalTitle={journal.title} />
          </article>
        )}
      </div>
    </main>
  );
}
