import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import styles from './admin.module.css';

interface AdminRouteGuardProps {
  children: ReactNode;
}

/**
 * 后台路由体验守卫（绝不是安全边界）
 * 真正的读写保护完全由 PostgreSQL RLS（private.is_admin()）、撤销 media 直接 DELETE 与 Storage Policies 强制执行
 */
export function AdminRouteGuard({ children }: AdminRouteGuardProps) {
  const authStatus = useAuthStore((s) => s.authStatus);
  const email = useAuthStore((s) => s.email);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const signOut = useAuthStore((s) => s.signOut);

  if (authStatus === 'loading') {
    return (
      <div className={styles.authWrap}>
        <div className={styles.authCard}>
          <h1 className={styles.authTitle}>正在核验管理身份…</h1>
          <p className={styles.authSub}>正在向服务端探测当前会话权限，请稍候。</p>
        </div>
      </div>
    );
  }

  if (authStatus === 'signed_out') {
    return <Navigate to="/admin/login" replace />;
  }

  if (!isAdmin) {
    return (
      <div className={styles.authWrap}>
        <div className={styles.authCard}>
          <h1 className={styles.authTitle}>无权进入管理后台</h1>
          <p className={styles.authSub}>
            当前账号（{email ?? '未知邮箱'}）不在管理员白名单内，无法访问后台管理功能。
          </p>
          <div className={styles.btnRow}>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => {
                void signOut();
              }}
            >
              退出当前账号
            </button>
            <Link to="/" className={styles.btn}>
              返回公开地球
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
