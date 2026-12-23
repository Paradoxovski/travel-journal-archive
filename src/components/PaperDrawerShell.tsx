import { useEffect, type ReactNode, type RefObject } from 'react';
import { useResizableWindow } from '../hooks/useResizableWindow';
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
 * - 桌面端左侧边缘中央配备与旅图橱窗一致的宽度控制点（共享 useResizableWindow，状态完全独立）：
 *   1) 按住左右拖动实时自由调整宽度（高度保持不变，右缘锚定）
 *   2) 连续双击进入/退出约 80% 可视面积的伪全屏（不调用 requestFullscreen）
 *   3) 拖动与双击互不冲突，绝不误触发关闭
 * - 移动端保留底部双段高度 Bottom Sheet（标准半屏 ↔ 扩展大屏）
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
  const resizeCtrl = useResizableWindow({
    defaultWidth: 404,
    minWidth: 320,
    enabled: !isMobile,
    rightInset: 18,
    verticalInset: 18,
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (resizeCtrl.isPseudoFullscreen) {
          resizeCtrl.exitPseudoFullscreen();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose, resizeCtrl]);

  const variantClass = isMobile
    ? `${styles.mobile} ${expanded ? styles.mobileExpanded : ''} ${
        open ? styles.mobileOpen : styles.mobileClosed
      }`
    : `${styles.desktop} ${open ? styles.desktopOpen : styles.desktopClosed}`;

  return (
    <aside
      ref={shellRef}
      className={`${styles.shell} ${fixed ? styles.fixed : ''} ${variantClass}`}
      style={!isMobile ? resizeCtrl.containerStyle : undefined}
      aria-label={ariaLabel}
      aria-hidden={!open}
      data-account-avoid
      data-testid="location-drawer-shell"
      data-expanded={resizeCtrl.isPseudoFullscreen || expanded ? 'true' : 'false'}
      data-pseudo-fullscreen={resizeCtrl.isPseudoFullscreen ? 'true' : 'false'}
    >
      {/* 桌面端最左侧边缘正中独立宽度控制把手：左右拖动调宽，双击进退 80% 伪全屏 */}
      {!isMobile && open ? (
        <button
          type="button"
          className={styles.expandHandle}
          aria-label={
            resizeCtrl.isPseudoFullscreen
              ? '双击恢复介绍栏原宽度，或左右拖动调节宽度'
              : '左右拖动调节介绍栏宽度，双击进入约80%伪全屏'
          }
          title="左右拖动调宽 · 连续双击进退约 80% 伪全屏"
          onPointerDown={resizeCtrl.handlePointerDown}
          onPointerMove={resizeCtrl.handlePointerMove}
          onPointerUp={resizeCtrl.handlePointerUp}
          onPointerCancel={resizeCtrl.handlePointerUp}
          onDoubleClick={resizeCtrl.handleDoubleClick}
          data-testid="drawer-expand-toggle"
        >
          <span className={styles.resizeGrip} aria-hidden="true" />
          <span className={styles.expandMicroLabel}>
            {resizeCtrl.isPseudoFullscreen ? '还原' : '调宽'}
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
