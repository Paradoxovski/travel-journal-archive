import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { FlashbackConfig, FlashbackPreset } from '../../types/blocks';
import {
  computeFrameDurations,
  FLASHBACK_PRESET_LIST,
  resolveFlashbackPreset,
  sanitizeFlashbackItems,
} from './flashbackTiming';
import styles from './FlashbackOverlay.module.css';

export interface FlashbackOverlayProps {
  /** 手记标题（展示在暗室顶部） */
  title: string;
  /** 旅行日期 */
  travelDate: string;
  /** 主地点标签（如「日本 · 京都」） */
  locationLabel?: string | null;
  /** 闪回配置（来自 journals.flashback_config） */
  config: FlashbackConfig;
  /** 系统减弱动态偏好（开启时禁用大幅缩放与白闪） */
  reducedMotion: boolean;
  /** 播放完毕、跳过、按 Esc 或全部图片失效时回调直达正文 */
  onComplete: () => void;
}

const WHITE_FLASH_MS = 320;

/**
 * 影院级 Special Journal 记忆闪回播放器
 * - 完整支持：播放/暂停、上一帧/下一帧、分段进度点击跳帧、三档节奏切换（慢镜/影院/快闪）、Esc 跳过、Space 暂停/继续
 * - 严格无阻塞兜底：空配置、单帧失败自动跳过、全部图片失败时立即结束并直达阅读页正文
 * - 完整清理全部 setTimeout，确保快速进入/退出与切页零泄漏
 */
export function FlashbackOverlay({
  title,
  travelDate,
  locationLabel,
  config,
  reducedMotion,
  onComplete,
}: FlashbackOverlayProps) {
  const rawItems = useMemo(
    () => sanitizeFlashbackItems(config.items),
    [config.items]
  );

  const [preset, setPreset] = useState<FlashbackPreset>(() =>
    resolveFlashbackPreset(config.defaultPreset)
  );
  const [failedIndices, setFailedIndices] = useState<Set<number>>(() => new Set());
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isFlashingOut, setIsFlashingOut] = useState(false);
  const [playNonce, setPlayNonce] = useState(0);

  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (exitTimerRef.current !== null) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const finishImmediately = useCallback(() => {
    if (completedRef.current) {
      return;
    }
    completedRef.current = true;
    clearTimers();
    onCompleteRef.current();
  }, [clearTimers]);

  const finishWithTransition = useCallback(() => {
    if (completedRef.current) {
      return;
    }
    clearTimers();
    if (reducedMotion) {
      finishImmediately();
      return;
    }
    setIsFlashingOut(true);
    exitTimerRef.current = setTimeout(() => {
      finishImmediately();
    }, WHITE_FLASH_MS);
  }, [clearTimers, finishImmediately, reducedMotion]);

  const validEntries = useMemo(
    () =>
      rawItems
        .map((item, originalIndex) => ({ item, originalIndex }))
        .filter((entry) => !failedIndices.has(entry.originalIndex)),
    [rawItems, failedIndices]
  );

  // 空配置或全部图片加载失败：立即无阻塞直达正文
  useEffect(() => {
    if (validEntries.length === 0) {
      finishImmediately();
    }
  }, [validEntries.length, finishImmediately]);

  // 保证 activeIndex 始终落在有效帧范围内
  const safeIndex =
    validEntries.length > 0
      ? Math.min(Math.max(activeIndex, 0), validEntries.length - 1)
      : 0;
  const currentEntry = validEntries[safeIndex] ?? null;

  const durations = useMemo(
    () => computeFrameDurations(validEntries.length, preset),
    [validEntries.length, preset]
  );
  const currentDurationMs = durations[safeIndex] ?? 1200;

  // 自动推进定时器
  useEffect(() => {
    if (
      completedRef.current ||
      isFlashingOut ||
      isPaused ||
      validEntries.length === 0
    ) {
      return;
    }
    timerRef.current = setTimeout(() => {
      if (safeIndex + 1 < validEntries.length) {
        setActiveIndex(safeIndex + 1);
      } else {
        finishWithTransition();
      }
    }, currentDurationMs);

    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [
    safeIndex,
    validEntries.length,
    currentDurationMs,
    isPaused,
    isFlashingOut,
    playNonce,
    finishWithTransition,
  ]);

  // 组件卸载时彻底清理全部定时器
  useEffect(() => clearTimers, [clearTimers]);

  // 键盘快捷键：Esc 跳过、Space 暂停/继续、左右方向键切换帧
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishImmediately();
      } else if (event.key === ' ') {
        event.preventDefault();
        setIsPaused((prev) => !prev);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setActiveIndex((prev) =>
          Math.min(prev + 1, Math.max(0, validEntries.length - 1))
        );
        setPlayNonce((n) => n + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setActiveIndex((prev) => Math.max(prev - 1, 0));
        setPlayNonce((n) => n + 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [finishImmediately, validEntries.length]);

  const handleImageError = useCallback((originalIndex: number) => {
    setFailedIndices((prev) => {
      if (prev.has(originalIndex)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(originalIndex);
      return next;
    });
    setPlayNonce((n) => n + 1);
  }, []);

  if (!currentEntry) {
    return null;
  }

  const counterText = `${String(safeIndex + 1).padStart(2, '0')} / ${String(
    validEntries.length
  ).padStart(2, '0')}`;

  const durationStyle = {
    '--fb-duration': `${currentDurationMs}ms`,
  } as CSSProperties;

  return (
    <div
      className={`${styles.overlay} ${isFlashingOut ? styles.overlayExiting : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 回忆闪回`}
      data-testid="flashback-overlay"
    >
      <div className={styles.backdropWrap} aria-hidden="true">
        <img
          key={`bg-${currentEntry.originalIndex}-${currentEntry.item.url}`}
          className={styles.backdropImg}
          src={currentEntry.item.url}
          alt=""
        />
        <div className={styles.backdropVignette} />
      </div>

      <header className={styles.topBar}>
        <div className={styles.metaCluster}>
          <span className={styles.eyebrow}>
            <span className={styles.vermilionDot} aria-hidden="true" />
            <span>SPECIAL MEMORY</span>
            <span>·</span>
            <span>{travelDate}</span>
            {locationLabel ? (
              <>
                <span>·</span>
                <span>{locationLabel}</span>
              </>
            ) : null}
          </span>
          <h2 className={styles.journalTitle}>{title}</h2>
        </div>

        <div className={styles.topActions}>
          <span className={styles.counter} aria-live="polite">
            {counterText}
          </span>
          <button
            type="button"
            className={styles.skipBtn}
            onClick={finishImmediately}
          >
            跳过回忆 (Esc)
          </button>
        </div>
      </header>

      <div className={styles.stage}>
        <div className={styles.frameShell} style={durationStyle}>
          <img
            key={`fg-${currentEntry.originalIndex}-${playNonce}-${preset}`}
            src={currentEntry.item.url}
            alt={currentEntry.item.caption || `${title} 第 ${safeIndex + 1} 幕`}
            className={`${styles.frameImg} ${
              reducedMotion ? styles.frameImgStatic : styles.frameImgAnimated
            }`}
            style={{ animationPlayState: isPaused ? 'paused' : 'running' }}
            onError={() => handleImageError(currentEntry.originalIndex)}
          />
        </div>

        <div className={styles.captionWrap}>
          {currentEntry.item.caption?.trim() ? (
            <p className={styles.caption}>{currentEntry.item.caption.trim()}</p>
          ) : (
            <p className={styles.captionFallback}>
              {locationLabel ? `${locationLabel} · ` : ''}MEMORY {counterText}
            </p>
          )}
        </div>
      </div>

      <footer className={styles.bottomBar}>
        <div className={styles.progressTrack} aria-label="闪回进度">
          {validEntries.map((entry, idx) => {
            const done = idx < safeIndex;
            const active = idx === safeIndex;
            return (
              <button
                key={`seg-${entry.originalIndex}`}
                type="button"
                className={styles.progressSegment}
                aria-label={`跳至第 ${idx + 1} 幕`}
                onClick={() => {
                  setActiveIndex(idx);
                  setPlayNonce((n) => n + 1);
                }}
              >
                <span className={styles.progressRail} style={durationStyle}>
                  <span
                    key={active ? `fill-${idx}-${playNonce}-${preset}` : `fill-${idx}`}
                    className={[
                      styles.progressFill,
                      done ? styles.progressFillDone : '',
                      active ? styles.progressFillActive : '',
                      active && isPaused ? styles.progressFillPaused : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  />
                </span>
              </button>
            );
          })}
        </div>

        <div className={styles.controlsRow}>
          <div className={styles.transportGroup}>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label="上一幕"
              disabled={safeIndex === 0}
              onClick={() => {
                setActiveIndex((prev) => Math.max(0, prev - 1));
                setPlayNonce((n) => n + 1);
              }}
            >
              ‹
            </button>
            <button
              type="button"
              className={styles.playPauseBtn}
              aria-label={isPaused ? '继续播放' : '暂停播放'}
              onClick={() => setIsPaused((prev) => !prev)}
            >
              {isPaused ? '继续播放' : '暂停'}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label={safeIndex + 1 < validEntries.length ? '下一幕' : '进入正文'}
              onClick={() => {
                if (safeIndex + 1 < validEntries.length) {
                  setActiveIndex((prev) => prev + 1);
                  setPlayNonce((n) => n + 1);
                } else {
                  finishWithTransition();
                }
              }}
            >
              ›
            </button>
          </div>

          <div className={styles.presetGroup} role="group" aria-label="闪回节奏">
            {FLASHBACK_PRESET_LIST.map((spec) => {
              const active = spec.id === preset;
              return (
                <button
                  key={spec.id}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.presetBtn} ${
                    active ? styles.presetBtnActive : ''
                  }`}
                  onClick={() => {
                    setPreset(spec.id);
                    setPlayNonce((n) => n + 1);
                  }}
                >
                  {spec.label}
                </button>
              );
            })}
          </div>
        </div>
      </footer>

      <div
        className={`${styles.whiteFlash} ${
          isFlashingOut ? styles.whiteFlashOn : ''
        }`}
        aria-hidden="true"
      />
    </div>
  );
}
