import { useEffect, type ReactNode, type RefObject } from 'react';
import styles from './PaperDrawerShell.module.css';

interface PaperDrawerShellProps {
  open: boolean;
  isMobile: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  shellRef?: RefObject<HTMLElement | null>;
  ariaLabel: string;
  onClose: () => void;
  /** 在可滚动页面（如无 WebGL 静态档案目录）中固定到视口 */
  fixed?: boolean;
  children: ReactNode;
}

/**
 * 右侧浅象牙画廊纸面档案窗口外壳
 * - 桌面端位于右侧，最左侧边缘垂直正中配备独立展宽/还原把手按钮（绝不触发打开手记）
 * - 移动端呈现为底部双段高度 Bottom Sheet（标准半屏 ↔ 扩展大屏）
 */
export function PaperDrawerShell({
  open,
  isMobile,
  expanded = false,
  onToggleExpand,
  shellRef,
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
    ? `${styles.mobile} ${expanded ? styles.mobileExpanded : ''} ${
        open ? styles.mobileOpen : styles.mobileClosed
      }`
    : `${styles.desktop} ${expanded ? styles.desktopExpanded : ''} ${
        open ? styles.desktopOpen : styles.desktopClosed
      }`;

  return (
    <aside
      ref={shellRef}
      className={`${styles.shell} ${fixed ? styles.fixed : ''} ${variantClass}`}
      aria-label={ariaLabel}
      aria-hidden={!open}
      data-testid="location-drawer-shell"
      data-expanded={expanded ? 'true' : 'false'}
    >
      {/* 桌面端最左侧边缘正中独立放大/还原按钮（仅调整窗口宽度，绝不打开手记） */}
      {!isMobile && onToggleExpand && open ? (
        <button
          type="button"
          className={styles.expandHandle}
          aria-label={expanded ? '恢复地点窗口标准宽度' : '展宽地点信息窗口'}
          aria-expanded={expanded}
          title={expanded ? '恢复标准宽度' : '展宽浏览地点与手记'}
          onClick={onToggleExpand}
          data-testid="drawer-expand-toggle"
        >
          <span className={styles.expandArrow} aria-hidden="true">
            {expanded ? '›' : '‹'}
          </span>
          <span className={styles.expandMicroLabel}>
            {expanded ? '收窄' : '展宽'}
          </span>
        </button>
      ) : null}

      <div className={styles.innerClip}>
        {isMobile ? (
          <div className={styles.mobileHeaderBar}>
            {onToggleExpand ? (
              <button
                type="button"
                className={styles.mobileExpandBtn}
                aria-expanded={expanded}
                onClick={onToggleExpand}
                data-testid="drawer-expand-toggle"
              >
                <span className={styles.handleBar} aria-hidden="true" />
                <span>{expanded ? '收起半屏 ↓' : '展开大屏 ↑'}</span>
              </button>
            ) : (
              <span className={styles.handleBar} aria-hidden="true" />
            )}
          </div>
        ) : null}

        <button
          type="button"
          className={styles.closeBtn}
          aria-label="关闭地点档案"
          title="关闭（Esc）"
          onClick={onClose}
        >
          ×
        </button>

        <div className={styles.scrollArea}>{children}</div>
      </div>
    </aside>
  );
}
