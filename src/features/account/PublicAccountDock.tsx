import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  getDisplayNameFromSession,
  signInWithEmailPassword,
  signUpWithEmailPassword,
} from '../../lib/supabase/authApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { formatAuthError } from '../../utils/errorFormat';
import { OPEN_PUBLIC_ACCOUNT_EVENT, type PublicAccountOpenDetail } from './accountEvents';
import { UserAvatar } from './UserAvatar';
import styles from './PublicAccountDock.module.css';

type AuthMode = 'login' | 'register';

export interface PublicAccountDockProps {
  /** map 为固定悬浮；inline 嵌入阅读页顶栏，不参与碰撞自动淡出。 */
  variant?: 'map' | 'inline';
}

/**
 * 公开端右上角用户入口。
 * - 地图档案页：由 MapPage 在进入档案后挂载；fixed 悬浮右上角，若与画廊 / 地点档案相交则自动淡出并禁用点击。
 * - 阅读页：inline 嵌入顶栏右侧，为阅读进度/标题留出弹性空间。
 */
export function PublicAccountDock({ variant = 'map' }: PublicAccountDockProps) {
  const authStatus = useAuthStore((s) => s.authStatus);
  const userId = useAuthStore((s) => s.userId);
  const email = useAuthStore((s) => s.email);
  const displayName = useAuthStore((s) => s.displayName);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const setDerivedFromSession = useAuthStore((s) => s.setDerivedFromSession);
  const signOut = useAuthStore((s) => s.signOut);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const panelId = `public-account-panel-${useId().replace(/:/g, '')}`;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AuthMode>('login');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [avoiding, setAvoiding] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [nameInput, setNameInput] = useState('');

  const visibleName = displayName?.trim() || email?.split('@')[0] || '旅人';
  // 主动打开账户面板时暂时显示入口，关闭后恢复地图上的碰撞避让。
  const isAvoiding = avoiding && !open;

  useEffect(() => {
    const handleOpen = (event: Event) => {
      const detail = (event as CustomEvent<PublicAccountOpenDetail>).detail;
      if (useAuthStore.getState().userId) return;
      setMode(detail?.mode === 'register' ? 'register' : 'login');
      setNotice(detail?.message ?? null);
      setErrorMsg(null);
      setOpen(true);
    };
    window.addEventListener(OPEN_PUBLIC_ACCOUNT_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_PUBLIC_ACCOUNT_EVENT, handleOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [open]);

  useEffect(() => {
    if (!open || userId) return;
    // 打开面板或切换登录/注册后，把焦点放到当前第一个可输入字段。
    const timer = window.setTimeout(() => {
      if (mode === 'register') nameInputRef.current?.focus();
      else emailInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mode, open, userId]);

  useEffect(() => {
    if (variant !== 'map') {
      setAvoiding(false);
      return;
    }
    let rafId: number | null = null;
    const observed = new WeakSet<Element>();
    let ro: ResizeObserver;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const root = rootRef.current;
        if (!root) return;
        const rect = root.getBoundingClientRect();
        let collision = false;
        const obstacles = document.querySelectorAll<HTMLElement>('[data-account-avoid]');
        for (const obstacle of obstacles) {
          if (root.contains(obstacle) || obstacle.contains(root)) continue;
          if (!observed.has(obstacle)) {
            observed.add(obstacle);
            ro.observe(obstacle);
          }
          const cs = window.getComputedStyle(obstacle);
          if (
            obstacle.getAttribute('aria-hidden') === 'true' ||
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            Number(cs.opacity) < 0.06
          ) {
            continue;
          }
          const o = obstacle.getBoundingClientRect();
          if (o.width <= 0 || o.height <= 0) continue;
          const overlapX = Math.min(rect.right, o.right) - Math.max(rect.left, o.left);
          const overlapY = Math.min(rect.bottom, o.bottom) - Math.max(rect.top, o.top);
          if (overlapX > 4 && overlapY > 4) {
            collision = true;
            break;
          }
        }
        setAvoiding(collision);
      });
    };
    ro = new ResizeObserver(schedule);
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'aria-hidden', 'hidden', 'data-account-avoid'],
    });
    ro.observe(document.documentElement);
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    const timer = window.setInterval(schedule, 900);
    schedule();
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      mo.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
      window.clearInterval(timer);
    };
  }, [variant]);

  const closePanel = () => {
    setOpen(false);
    setErrorMsg(null);
    setPassword('');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    const cleanEmail = emailInput.trim();
    if (!cleanEmail || !password) {
      setErrorMsg('请输入邮箱与密码。');
      return;
    }
    if (mode === 'register' && !nameInput.trim()) {
      setErrorMsg('请输入显示名称，它将显示在评论和头像旁。');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        const result = await signInWithEmailPassword(cleanEmail, password);
        if (!result.session) {
          setErrorMsg('未能建立有效登录会话，请稍后重试。');
          return;
        }
        setDerivedFromSession(
          result.session.user.id,
          result.session.user.email ?? cleanEmail,
          result.isAdmin,
          getDisplayNameFromSession(result.session)
        );
        closePanel();
      } else {
        const result = await signUpWithEmailPassword(
          cleanEmail,
          password,
          nameInput
        );
        if (result.needsEmailConfirmation) {
          setMode('login');
          setNotice(`验证邮件已发送至 ${cleanEmail}。请先完成邮箱验证，再在这里登录。`);
          setPassword('');
          return;
        }
        if (result.session) {
          setDerivedFromSession(
            result.session.user.id,
            result.session.user.email ?? cleanEmail,
            result.isAdmin,
            getDisplayNameFromSession(result.session) || nameInput.trim()
          );
          closePanel();
        }
      }
    } catch (cause: unknown) {
      setErrorMsg(formatAuthError(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await signOut();
      closePanel();
    } catch (cause: unknown) {
      setErrorMsg(formatAuthError(cause));
    } finally {
      setBusy(false);
    }
  };

  if (authStatus === 'loading') {
    return (
      <div
        className={`${styles.dock} ${variant === 'inline' ? styles.inline : ''}`}
        aria-label="正在读取登录状态"
      >
        <span className={styles.guestAvatar} aria-hidden="true">…</span>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={`${styles.dock} ${variant === 'inline' ? styles.inline : ''} ${
        open ? styles.dockOpen : ''
      } ${isAvoiding ? styles.avoiding : ''}`}
      aria-hidden={isAvoiding || undefined}
      data-testid={`public-account-dock-${variant}`}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`${styles.accountTrigger} ${userId ? styles.signedIn : styles.guest}`}
        aria-label={userId ? `当前用户 ${visibleName}，打开账户菜单` : '登录或注册账户'}
        aria-haspopup={userId ? 'menu' : 'dialog'}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        tabIndex={isAvoiding ? -1 : 0}
        onClick={() => {
          setErrorMsg(null);
          if (!open) setNotice(null);
          setOpen((prev) => !prev);
        }}
        data-testid="public-account-trigger"
      >
        <span className={styles.name}>{userId ? visibleName : '登录 / 注册'}</span>
        {userId ? (
          <UserAvatar name={visibleName} size={variant === 'inline' ? 30 : 36} />
        ) : (
          <span className={styles.guestAvatar} aria-hidden="true">旅</span>
        )}
      </button>

      {open ? (
        <div
          id={panelId}
          className={styles.panel}
          role={userId ? 'menu' : 'dialog'}
          aria-label={userId ? '账户菜单' : '登录或注册账户'}
          data-testid="public-account-panel"
        >
          {userId ? (
            <>
              <div className={styles.profileHead}>
                <UserAvatar name={visibleName} size={46} />
                <div className={styles.profileInfo}>
                  <strong>{visibleName}</strong>
                  <span>{email ?? '已登录用户'}</span>
                  {isAdmin ? <span className={styles.adminBadge}>档案管理员</span> : null}
                </div>
              </div>
              <div className={styles.menuActions}>
                {isAdmin ? (
                  <Link to="/admin" className={styles.primaryAction} onClick={closePanel}>
                    进入管理后台
                  </Link>
                ) : null}
                <button
                  type="button"
                  className={styles.secondaryAction}
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                  data-testid="public-account-signout"
                >
                  {busy ? '正在退出…' : '退出登录'}
                </button>
              </div>
              {errorMsg ? <div className={styles.error} role="alert">{errorMsg}</div> : null}
            </>
          ) : (
            <>
              <div className={styles.authHeader}>
                <span className={styles.eyebrow}>TRAVELER PASSPORT</span>
                <strong>{mode === 'login' ? '欢迎回来' : '成为档案馆旅人'}</strong>
                <span>登录后可以评论手记、点亮照片爱心。</span>
              </div>
              <div className={styles.tabs} role="tablist" aria-label="登录或注册">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  className={`${styles.tab} ${mode === 'login' ? styles.tabActive : ''}`}
                  onClick={() => {
                    setMode('login');
                    setErrorMsg(null);
                    setNotice(null);
                  }}
                  data-testid="public-auth-tab-login"
                >
                  登录
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  className={`${styles.tab} ${mode === 'register' ? styles.tabActive : ''}`}
                  onClick={() => {
                    setMode('register');
                    setErrorMsg(null);
                    setNotice(null);
                  }}
                  data-testid="public-auth-tab-register"
                >
                  注册新账户
                </button>
              </div>
              {notice ? <div className={styles.notice} role="status">{notice}</div> : null}
              {errorMsg ? <div className={styles.error} role="alert">{errorMsg}</div> : null}
              <form className={styles.form} onSubmit={(event) => void handleSubmit(event)}>
                {mode === 'register' ? (
                  <label className={styles.field} htmlFor="public-auth-name">
                    <span>显示名称</span>
                    <input
                      ref={nameInputRef}
                      id="public-auth-name"
                      type="text"
                      maxLength={40}
                      autoComplete="nickname"
                      placeholder="用于评论和圆形头像，例如：山间旅人"
                      value={nameInput}
                      disabled={busy}
                      onChange={(event) => setNameInput(event.target.value)}
                      data-testid="public-auth-name"
                    />
                  </label>
                ) : null}
                <label className={styles.field} htmlFor="public-auth-email">
                  <span>邮箱</span>
                  <input
                    ref={emailInputRef}
                    id="public-auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder="you@example.com"
                    value={emailInput}
                    disabled={busy}
                    onChange={(event) => setEmailInput(event.target.value)}
                    data-testid="public-auth-email"
                  />
                </label>
                <label className={styles.field} htmlFor="public-auth-password">
                  <span>密码</span>
                  <input
                    id="public-auth-password"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    minLength={mode === 'register' ? 6 : undefined}
                    required
                    placeholder={mode === 'register' ? '至少 6 位' : '输入密码'}
                    value={password}
                    disabled={busy}
                    onChange={(event) => setPassword(event.target.value)}
                    data-testid="public-auth-password"
                  />
                </label>
                <button
                  type="submit"
                  className={styles.submitBtn}
                  disabled={busy}
                  data-testid="public-auth-submit"
                >
                  {busy ? '请稍候…' : mode === 'login' ? '登录旅人账户' : '创建旅人账户'}
                </button>
              </form>
              <p className={styles.footnote}>
                管理员账号也可以直接在这里登录，登录后可从头像菜单进入管理后台。
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
