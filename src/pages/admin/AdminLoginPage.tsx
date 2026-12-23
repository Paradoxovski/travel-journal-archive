import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import styles from '../../features/admin/admin.module.css';
import {
  getDisplayNameFromSession,
  signInWithEmailPassword,
  signOutAuth,
} from '../../lib/supabase/authApi';
import { isSupabaseConfigured } from '../../lib/supabase/client';
import { useAuthStore } from '../../stores/useAuthStore';
import { formatAuthError } from '../../utils/errorFormat';

/**
 * 管理员登录页（/admin/login）
 * 登录成功后立即通过公开 RPC public.is_current_user_admin() 探测身份；
 * 非管理员立即登出并提示无权进入。
 */
export function AdminLoginPage() {
  const navigate = useNavigate();
  const authStatus = useAuthStore((s) => s.authStatus);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const setDerivedFromSession = useAuthStore((s) => s.setDerivedFromSession);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (authStatus === 'signed_in' && isAdmin) {
    return <Navigate to="/admin" replace />;
  }

  const configured = isSupabaseConfigured();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg('请输入管理员邮箱与密码。');
      return;
    }

    setSubmitting(true);
    try {
      const { session, isAdmin: verifiedAdmin } = await signInWithEmailPassword(
        trimmedEmail,
        password
      );
      if (!session) {
        setErrorMsg('未能建立有效登录会话，请重试。');
        return;
      }
      if (!verifiedAdmin) {
        await signOutAuth();
        setDerivedFromSession(null, null, false);
        setErrorMsg('该账号不在管理员白名单内，已自动退出登录。');
        return;
      }

      setDerivedFromSession(
        session.user.id,
        session.user.email ?? trimmedEmail,
        true,
        getDisplayNameFromSession(session)
      );
      navigate('/admin', { replace: true });
    } catch (error) {
      setErrorMsg(formatAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.authWrap}>
      <section className={styles.authCard} aria-labelledby="admin-login-title">
        <h1 id="admin-login-title" className={styles.authTitle}>
          档案馆管理登录
        </h1>
        <p className={styles.authSub}>
          仅限白名单管理员账号访问。后台所有读写保护均由数据库 RLS 与 Storage 策略强制执行。
        </p>

        {!configured ? (
          <div className={styles.noticeError} role="alert">
            当前环境缺少 Supabase 公开配置（VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY），无法登录。
          </div>
        ) : null}

        {errorMsg ? (
          <div className={styles.noticeError} role="alert">
            {errorMsg}
          </div>
        ) : null}

        <form className={styles.form} onSubmit={(e) => void handleSubmit(e)}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="admin-email">
              邮箱
            </label>
            <input
              id="admin-email"
              className={styles.input}
              type="email"
              autoComplete="email"
              required
              value={email}
              disabled={submitting || !configured}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@example.com"
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="admin-password">
              密码
            </label>
            <input
              id="admin-password"
              className={styles.input}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              disabled={submitting || !configured}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入登录密码"
            />
          </div>

          <div className={styles.btnRow} style={{ marginTop: 6 }}>
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={submitting || !configured}
            >
              {submitting ? '正在登录并核验…' : '登录后台'}
            </button>
            <Link to="/" className={styles.btn}>
              返回公开地球
            </Link>
          </div>
        </form>
      </section>
    </div>
  );
}
