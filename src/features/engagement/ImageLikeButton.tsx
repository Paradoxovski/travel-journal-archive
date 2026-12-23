import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import styles from './ImageLikeButton.module.css';

export interface ImageLikeButtonProps {
  count: number;
  liked: boolean;
  pending?: boolean;
  onToggle: () => void;
  variant?: 'paper' | 'dark' | 'gallery';
  /** 旅图橱窗等可拖动区域内的按钮需要阻止拖拽 / 点击透传。 */
  isolatePointer?: boolean;
  showLabel?: boolean;
}

export function ImageLikeButton({
  count,
  liked,
  pending = false,
  onToggle,
  variant = 'paper',
  isolatePointer = false,
  showLabel = true,
}: ImageLikeButtonProps) {
  const stop = (event: ReactMouseEvent | ReactPointerEvent) => {
    if (isolatePointer) event.stopPropagation();
  };
  return (
    <button
      type="button"
      className={`${styles.likeButton} ${styles[variant]} ${
        liked ? styles.liked : ''
      } ${pending ? styles.pending : ''}`}
      aria-label={liked ? `取消点赞，当前 ${count} 个赞` : `点赞，当前 ${count} 个赞`}
      aria-pressed={liked}
      title={liked ? '再点一次取消点赞' : '喜欢这张照片？点个赞'}
      disabled={pending}
      onClick={(event) => {
        stop(event);
        onToggle();
      }}
      onPointerDown={stop}
      data-testid="image-like-button"
      data-liked={liked ? 'true' : 'false'}
    >
      <span className={styles.heart} aria-hidden="true">
        {liked ? '♥' : '♡'}
      </span>
      {showLabel ? <span className={styles.label}>赞</span> : null}
      <span className={styles.count} data-testid="image-like-count">
        {count}
      </span>
    </button>
  );
}
