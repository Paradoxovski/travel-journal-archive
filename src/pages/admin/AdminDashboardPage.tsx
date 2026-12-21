import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import styles from '../../features/admin/admin.module.css';
import {
  fetchAdminDashboardStats,
  type AdminDashboardStats,
} from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';

export function AdminDashboardPage() {
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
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
  }, []);

  return (
    <div>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>档案馆概览</h1>
          <p className={styles.pageDesc}>实时汇总云端数据库内容状态与待授权手记提醒。</p>
        </div>
        <div className={styles.btnRow}>
          <Link to="/admin/journals" className={styles.btnPrimary}>
            管理手记
          </Link>
          <Link to="/admin/media" className={styles.btn}>
            上传图片
          </Link>
        </div>
      </div>

      {errorMsg ? <div className={styles.noticeError}>{errorMsg}</div> : null}

      <div data-tour="dashboard-stats">
        {loading || !stats ? (
          <div className={styles.emptyText}>正在加载统计数据…</div>
        ) : (
          <>
            <div className={styles.statsGrid}>
            <div className={styles.statCard}>
              <div className={styles.statLabel}>已发布手记</div>
              <div className={styles.statValue}>{stats.journalPublishedCount}</div>
            </div>
            <div className={styles.statCard}>
              <div className={styles.statLabel}>草稿手记</div>
              <div className={styles.statValue}>{stats.journalDraftCount}</div>
            </div>
            <div className={styles.statCard}>
              <div className={styles.statLabel}>已归档手记</div>
              <div className={styles.statValue}>{stats.journalArchivedCount}</div>
            </div>
            <div className={styles.statCard}>
              <div className={styles.statLabel}>旅程总数</div>
              <div className={styles.statValue}>{stats.tripCount}</div>
            </div>
            <div className={styles.statCard}>
              <div className={styles.statLabel}>地点总数</div>
              <div className={styles.statValue}>{stats.locationCount}</div>
            </div>
            <div className={styles.statCard}>
              <div className={styles.statLabel}>媒体文件数</div>
              <div className={styles.statValue}>{stats.mediaCount}</div>
            </div>
          </div>

          <section className={styles.panel}>
            <h2 className={styles.panelTitle}>
              待确认授权手记（permission_status = pending · {stats.pendingJournals.length}）
            </h2>
            {stats.pendingJournals.length === 0 ? (
              <div className={styles.emptyText}>当前没有待确认授权的手记。</div>
            ) : (
              <div className={styles.itemList}>
                {stats.pendingJournals.map((j) => (
                  <div key={j.id} className={styles.itemCard}>
                    <div className={styles.itemMain}>
                      <div className={styles.itemTitle}>
                        {j.title}
                        <span className={`${styles.badge} ${styles.badgeWarn}`}>pending</span>
                      </div>
                      <div className={styles.itemMeta}>
                        {j.travel_date} · slug: {j.slug} · 状态: {j.status}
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
        </>
      )}
      </div>
    </div>
  );
}
