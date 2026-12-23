import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import styles from '../../features/admin/admin.module.css';
import {
  fetchAdminDashboardStats,
  type AdminDashboardStats,
} from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';

const STATUS_TEXT: Record<string, string> = {
  published: '已发布',
  draft: '草稿',
  archived: '已归档',
};

function authorLabel(
  journal: AdminDashboardStats['recentJournals'][number]
): string {
  if (journal.author_display_mode !== 'name') return '未以姓名署名';
  return journal.author_name?.trim() || '未填写作者';
}

export function AdminDashboardPage() {
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    fetchAdminDashboardStats()
      .then((data) => {
        if (!cancelled) {
          setStats(data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(formatDbError(err, '读取后台统计数据失败'));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const totalJournals = stats
    ? stats.journalPublishedCount +
      stats.journalDraftCount +
      stats.journalArchivedCount
    : 0;
  const publishedPct =
    totalJournals > 0
      ? Math.round((stats!.journalPublishedCount / totalJournals) * 100)
      : 0;
  const draftPct =
    totalJournals > 0
      ? Math.round((stats!.journalDraftCount / totalJournals) * 100)
      : 0;
  const archivedPct = totalJournals > 0 ? 100 - publishedPct - draftPct : 0;
  const todayLabel = new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(new Date());

  return (
    <div className={styles.dashboardPage}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>档案馆概览</h1>
          <p className={styles.pageDesc}>
            实时汇总云端数据库内容状态与待授权手记提醒。
          </p>
        </div>
        <div className={styles.btnRow}>
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.btnSmall}`}
            disabled={loading}
            onClick={() => setReloadTick((value) => value + 1)}
          >
            {loading ? '刷新中…' : '刷新概览'}
          </button>
          <Link to="/admin/journals" className={styles.btnPrimary}>
            管理手记
          </Link>
          <Link to="/admin/media" className={styles.btn}>
            上传图片
          </Link>
        </div>
      </div>

      {errorMsg ? (
        <div className={styles.noticeError} role="alert">
          {errorMsg}
        </div>
      ) : null}

      <div data-tour="dashboard-stats">
        {loading && !stats ? (
          <div className={styles.dashboardSkeletons} aria-label="正在加载概览">
            <div className={styles.dashboardSkeletonWide} />
            <div className={styles.dashboardSkeletonRow}>
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>
        ) : stats ? (
          <>
            <section className={styles.dashboardWelcome}>
              <div>
                <span className={styles.dashboardEyebrow}>ARCHIVE DESK · {todayLabel}</span>
                <h2>今天，想继续整理哪一段旅程？</h2>
                <p>
                  已归档 <strong>{totalJournals}</strong> 篇手记，其中{' '}
                  <strong>{stats.journalPublishedCount}</strong> 篇正在被公开阅读。
                   {stats.pendingJournals.length > 0
                    ? ` 还有 ${stats.pendingJournals.length} 篇手记等待确认授权。`
                    : ' 所有手记授权状态都已处理妥当。'}
                </p>
              </div>
              <div className={styles.dashboardWelcomeActions}>
                <Link to="/admin/journals" className={styles.dashboardPrimaryCta}>
                  新建一篇手记 <span aria-hidden="true">→</span>
                </Link>
                <Link to="/" className={styles.dashboardGhostCta}>
                  查看公开档案馆
                </Link>
              </div>
            </section>

            <div className={styles.statsGrid}>
              <div className={`${styles.statCard} ${styles.statCardPublished}`}>
                <div className={styles.statTopline}>
                  <span className={styles.statLabel}>已发布手记</span>
                  <span className={styles.statMark}>01</span>
                </div>
                <div className={styles.statValue}>{stats.journalPublishedCount}</div>
                <span className={styles.statFoot}>正在公开页面呈现</span>
              </div>
              <div className={`${styles.statCard} ${styles.statCardDraft}`}>
                <div className={styles.statTopline}>
                  <span className={styles.statLabel}>草稿手记</span>
                  <span className={styles.statMark}>02</span>
                </div>
                <div className={styles.statValue}>{stats.journalDraftCount}</div>
                <span className={styles.statFoot}>还留在你的编辑桌</span>
              </div>
              <div className={`${styles.statCard} ${styles.statCardArchive}`}>
                <div className={styles.statTopline}>
                  <span className={styles.statLabel}>已归档手记</span>
                  <span className={styles.statMark}>03</span>
                </div>
                <div className={styles.statValue}>{stats.journalArchivedCount}</div>
                <span className={styles.statFoot}>被妥善收起的旧时光</span>
              </div>
              <div className={`${styles.statCard} ${styles.statCardTrips}`}>
                <div className={styles.statTopline}>
                  <span className={styles.statLabel}>旅程总数</span>
                  <span className={styles.statMark}>04</span>
                </div>
                <div className={styles.statValue}>{stats.tripCount}</div>
                <span className={styles.statFoot}>串联地点与路线</span>
              </div>
              <div className={`${styles.statCard} ${styles.statCardPlaces}`}>
                <div className={styles.statTopline}>
                  <span className={styles.statLabel}>地点总数</span>
                  <span className={styles.statMark}>05</span>
                </div>
                <div className={styles.statValue}>{stats.locationCount}</div>
                <span className={styles.statFoot}>地球上的真实坐标</span>
              </div>
              <div className={`${styles.statCard} ${styles.statCardMedia}`}>
                <div className={styles.statTopline}>
                  <span className={styles.statLabel}>媒体文件数</span>
                  <span className={styles.statMark}>06</span>
                </div>
                <div className={styles.statValue}>{stats.mediaCount}</div>
                <span className={styles.statFoot}>可被手记与橱窗使用</span>
              </div>
            </div>

            <div className={styles.dashboardColumns}>
              <div className={styles.dashboardColumn}>
                <section className={styles.panel}>
                  <div className={styles.dashboardPanelHead}>
                    <div>
                      <span className={styles.dashboardSectionEyebrow}>CONTENT MIX</span>
                      <h2 className={styles.panelTitle}>手记内容构成</h2>
                    </div>
                    <span className={styles.dashboardBigNumber}>{totalJournals} 篇</span>
                  </div>
                  <div className={styles.dashboardMixBar} aria-hidden="true">
                    <span style={{ width: `${publishedPct}%` }} />
                    <span style={{ width: `${draftPct}%` }} />
                    <span style={{ width: `${archivedPct}%` }} />
                  </div>
                  <div className={styles.dashboardLegend}>
                    <span><i className={styles.legendPublished} />已发布 {stats.journalPublishedCount} · {publishedPct}%</span>
                    <span><i className={styles.legendDraft} />草稿 {stats.journalDraftCount} · {draftPct}%</span>
                    <span><i className={styles.legendArchive} />已归档 {stats.journalArchivedCount} · {archivedPct}%</span>
                  </div>
                  <p className={styles.dashboardPanelNote}>
                    从草稿到发布，所有手记都在这里一目了然。需要继续写作或调整授权状态时，可前往手记管理。
                  </p>
                </section>

                <section className={styles.panel}>
                  <div className={styles.dashboardPanelHead}>
                    <div>
                      <span className={styles.dashboardSectionEyebrow}>RECENTLY EDITED</span>
                      <h2 className={styles.panelTitle}>最近更新的手记</h2>
                    </div>
                    <Link to="/admin/journals" className={styles.dashboardTextLink}>
                      全部手记 →
                    </Link>
                  </div>
                  {stats.recentJournals.length === 0 ? (
                    <div className={styles.emptyText}>还没有手记，从新建第一篇开始吧。</div>
                  ) : (
                    <div className={styles.dashboardRecentList}>
                      {stats.recentJournals.map((journal) => (
                        <Link
                          key={journal.id}
                          to={`/admin/journals/${journal.id}/edit`}
                          className={styles.dashboardRecentItem}
                        >
                          <div className={styles.dashboardRecentMain}>
                            <strong>{journal.title}</strong>
                            <span>
                              {journal.travel_date} · {authorLabel(journal)}
                            </span>
                          </div>
                          <span className={`${styles.badge} ${
                            journal.status === 'published'
                              ? styles.badgePub
                              : journal.status === 'archived'
                                ? styles.badgeArchived
                                : styles.badgeDraft
                          }`}>
                            {STATUS_TEXT[journal.status] ?? journal.status}
                          </span>
                          <span className={styles.dashboardRecentArrow} aria-hidden="true">↗</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              <div className={styles.dashboardColumn}>
                <section className={styles.panel}>
                  <span className={styles.dashboardSectionEyebrow}>QUICK START</span>
                  <h2 className={styles.panelTitle}>常用入口</h2>
                  <div className={styles.dashboardQuickGrid}>
                    <Link to="/admin/journals" className={styles.dashboardQuickCard}>
                      <span className={styles.dashboardQuickIcon} aria-hidden="true">✎</span>
                      <strong>写手记</strong>
                      <small>新建手记与编辑正文</small>
                    </Link>
                    <Link to="/admin/trips" className={styles.dashboardQuickCard}>
                      <span className={styles.dashboardQuickIcon} aria-hidden="true">⌁</span>
                      <strong>整理旅程</strong>
                      <small>路线、站点与旅程封面</small>
                    </Link>
                    <Link to="/admin/locations" className={styles.dashboardQuickCard}>
                      <span className={styles.dashboardQuickIcon} aria-hidden="true">◎</span>
                      <strong>维护地点</strong>
                      <small>坐标、地区与代表封面</small>
                    </Link>
                    <Link to="/admin/media" className={styles.dashboardQuickCard}>
                      <span className={styles.dashboardQuickIcon} aria-hidden="true">▧</span>
                      <strong>媒体与文件夹</strong>
                      <small>上传、归类与安全删除</small>
                    </Link>
                  </div>
                </section>

                <section className={`${styles.panel} ${stats.pendingJournals.length > 0 ? styles.dashboardPendingWarn : ''}`}>
                  <div className={styles.dashboardPanelHead}>
                    <div>
                      <span className={styles.dashboardSectionEyebrow}>PERMISSIONS</span>
                      <h2 className={styles.panelTitle}>
                        待确认授权手记（{stats.pendingJournals.length} 篇）
                      </h2>
                    </div>
                    <span className={styles.dashboardPendingCount}>{stats.pendingJournals.length}</span>
                  </div>
                  {stats.pendingJournals.length === 0 ? (
                    <div className={styles.dashboardAllClear}>
                      <span aria-hidden="true">✓</span>
                      <div>
                        <strong>当前没有待确认授权的手记。</strong>
                        <small>所有已收录手记的授权状态都已确认。</small>
                      </div>
                    </div>
                  ) : (
                    <div className={styles.itemList}>
                      {stats.pendingJournals.map((journal) => (
                        <div key={journal.id} className={styles.itemCard}>
                          <div className={styles.itemMain}>
                            <div className={styles.itemTitle}>{journal.title}</div>
                            <div className={styles.itemMeta}>
                              {journal.travel_date} · {STATUS_TEXT[journal.status] ?? journal.status}
                            </div>
                          </div>
                          <Link to="/admin/journals" className={`${styles.btn} ${styles.btnSmall}`}>
                            去处理
                          </Link>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
