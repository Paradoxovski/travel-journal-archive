import styles from './StampBadge.module.css';

interface StampBadgeProps {
  label: string;
  variant?: 'stamp' | 'special' | 'normal';
}

/** 复古邮戳与手记类型徽章（纯展示组件） */
export function StampBadge({ label, variant = 'stamp' }: StampBadgeProps) {
  const className =
    variant === 'special'
      ? styles.special
      : variant === 'normal'
        ? styles.normal
        : styles.stamp;
  return <span className={className}>{label}</span>;
}
