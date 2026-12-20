import styles from './GlassMenuButton.module.css';

interface GlassMenuButtonProps {
  open: boolean;
  onClick: () => void;
  ariaControls?: string;
}

/** YBCA 极简悬浮液态玻璃菜单按钮（三横线平滑变形为 ×） */
export function GlassMenuButton({
  open,
  onClick,
  ariaControls,
}: GlassMenuButtonProps) {
  return (
    <button
      type="button"
      className={`${styles.button} ${open ? styles.open : ''}`}
      aria-label={open ? '收起主菜单' : '打开主菜单'}
      aria-expanded={open}
      aria-controls={ariaControls}
      onClick={onClick}
    >
      <div className={styles.lines} aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </button>
  );
}
