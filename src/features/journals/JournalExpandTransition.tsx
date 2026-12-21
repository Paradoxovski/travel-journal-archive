import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useTransitionStore } from '../../stores/useTransitionStore';
import styles from './JournalExpandTransition.module.css';

/**
 * 全局手记全屏扩展过渡层（状态三）
 * - 起点严格对齐右侧信息窗当前真实边界（正常态、放大态或移动端 Bottom Sheet）
 * - 360ms 平滑扩展覆盖整个浏览器视口，随即切换路由至 /journals/:slug 并淡出显影阅读页
 */
export function JournalExpandTransition() {
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  const active = useTransitionStore((s) => s.active);
  const phase = useTransitionStore((s) => s.phase);
  const markFading = useTransitionStore((s) => s.markFading);
  const clearTransition = useTransitionStore((s) => s.clearTransition);

  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!active || phase !== 'expanding') {
      setExpanded(false);
      return;
    }

    if (reducedMotion) {
      navigate(`/journals/${active.slug}`);
      clearTransition();
      return;
    }

    // 下一动画帧触发布局向 100vw × 100dvh 扩展
    const rafId = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        setExpanded(true);
      });
    });

    const navTimer = setTimeout(() => {
      navigate(`/journals/${active.slug}`);
      markFading();
    }, 340);

    const cleanupTimer = setTimeout(() => {
      clearTransition();
    }, 620);

    return () => {
      window.cancelAnimationFrame(rafId);
      clearTimeout(navTimer);
      clearTimeout(cleanupTimer);
    };
  }, [active, phase, reducedMotion, navigate, markFading, clearTransition]);

  if (!active) {
    return null;
  }

  const rect = active.sourceRect;
  const boxStyle = expanded
    ? {
        left: '0px',
        top: '0px',
        width: '100vw',
        height: '100dvh',
        borderRadius: '0px',
      }
    : {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        borderRadius: `${rect.borderRadius}px`,
      };

  return (
    <div
      className={`${styles.layer} ${phase === 'fading' ? styles.fading : ''}`}
      style={boxStyle}
      aria-hidden="true"
      data-testid="journal-expand-transition"
    >
      <div
        className={`${styles.innerHint} ${
          expanded ? styles.innerHintVisible : ''
        }`}
      >
        <div className={styles.eyebrow}>OPENING ARCHIVE JOURNAL</div>
        <h2 className={styles.title}>{active.title}</h2>
      </div>
    </div>
  );
}
