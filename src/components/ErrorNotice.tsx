import styles from './ErrorNotice.module.css';

interface ErrorNoticeProps {
  badge?: string;
  title: string;
  description: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** 纸感错误与降级提示卡片（纯展示组件，不依赖地图引擎或数据层） */
export function ErrorNotice({
  badge = '环境提示',
  title,
  description,
  detail,
  actionLabel,
  onAction,
}: ErrorNoticeProps) {
  return (
    <div className={styles.wrapper} role="alert" aria-live="polite">
      <section className={styles.card}>
        <span className={styles.badge}>{badge}</span>
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.description}>{description}</p>
        {detail ? <p className={styles.detail}>{detail}</p> : null}
        {actionLabel && onAction ? (
          <button type="button" className={styles.action} onClick={onAction}>
            {actionLabel}
          </button>
        ) : null}
      </section>
    </div>
  );
}
