import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import { AdminGuideTour } from './AdminGuideTour';
import styles from './admin.module.css';

const NAV_ITEMS = [
  { to: '/admin', label: '概览', end: true },
  { to: '/admin/trips', label: '旅程管理', end: false },
  { to: '/admin/locations', label: '地点管理', end: false },
  { to: '/admin/journals', label: '手记管理', end: false },
  { to: '/admin/media', label: '媒体库', end: false },
];

/**
 * 管理员后台统一壳层（侧栏导航 + 移动端编辑提醒 + 退出）
 */
export function AdminLayout() {
  const navigate = useNavigate();
  const email = useAuthStore((s) => s.email);
  const signOut = useAuthStore((s) => s.signOut);
  const [guideOpen, setGuideOpen] = useState(false);

  const handleLogout = async () => {
    await signOut();
    navigate('/admin/login', { replace: true });
  };

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar} aria-label="后台导航">
        <div className={styles.brandBlock}>
          <div className={styles.brandTitle}>旅行手账档案馆</div>
          <div className={styles.brandSub}>Admin Console</div>
        </div>

        <nav className={styles.navList} data-tour="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `${styles.navLink} ${isActive ? styles.navLinkActive : ''}`
              }
            >
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className={styles.sidebarFooter}>
          {email ? <div className={styles.userEmail}>{email}</div> : null}
          <button
            type="button"
            className={styles.btn}
            onClick={() => setGuideOpen(true)}
            data-testid="open-admin-guide-btn"
          >
            ✦ 后台使用引导
          </button>
          <Link to="/" className={styles.btn}>
            ← 返回公开地图
          </Link>
          <button
            type="button"
            className={styles.btnDanger}
            onClick={() => {
              void handleLogout();
            }}
          >
            退出登录
          </button>
        </div>
      </aside>

      <main className={styles.main}>
        <div className={styles.mobileBanner} role="note">
          复杂手记编辑与批量图片管理请优先使用桌面端浏览器操作。
        </div>
        <Outlet />
      </main>

      <AdminGuideTour open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
