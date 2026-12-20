import { useEffect, type ReactNode } from 'react';
import styles from './PaperDrawerShell.module.css';

interface PaperDrawerShellProps {
  open: boolean;
  isMobile: boolean;
  ariaLabel: string;
  onClose: () => void;
  /** 在可滚动页面（如无 WebGL 静态档案目录）中固定到视口 */
  fixed?: boolean;
  children: ReactNode;
}

/**
 * 暖色纸质档案抽屉外壳（纯展示组件）
 * 桌面端呈现为左侧浮层卡片，移动端呈现为底部 58% 上滑 Bottom Sheet
 */
export function PaperDrawerShell({
  open,
  isMobile,
  ariaLabel,
  onClose,
  fixed = false,
  children,
}: PaperDrawerShellProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  const variantClass = isMobile
    ? `${styles.mobile} ${open ? styles.mobileOpen : styles.mobileClosed}`
    : `${styles.desktop} ${fixed ? styles.fixedDesktop : ''} ${open ? styles.desktopOpen : styles.desktopClosed}`;

  return (
    <aside
      className={`${styles.shell} ${fixed ? styles.fixed : ''} ${variantClass}`}
      aria-label={ariaLabel}
      aria-hidden={!open}
    >
      {isMobile ? (
        <div className={styles.handleWrap} aria-hidden="true">
          <div className={styles.handleBar} />
        </div>
      ) : null}

      <button
        type="button"
        className={styles.closeBtn}
        aria-label="关闭地点档案"
        title="关闭（Esc）"
        onClick={onClose}
      >
        ✕
      </button>

      <div className={styles.scrollArea}>{children}</div>
    </aside>
  );
}
