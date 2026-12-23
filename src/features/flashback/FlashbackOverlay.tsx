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
import {
  MAX_FLASHBACK_ZOOM,
  MIN_FLASHBACK_ZOOM,
  normalizeFlashbackFraming,
  type FlashbackFraming,
} from './flashbackFraming';
import styles from './FlashbackOverlay.module.css';

export interface FlashbackOverlayProps {
  title: string;
  travelDate: string;
  locationLabel?: string | null;
  config: FlashbackConfig;
  reducedMotion: boolean;
  /** 正式播放看完/跳过后关闭；编辑器预览时用作关闭预览。 */
  onComplete: () => void;
  /** 编辑器内嵌预览：显示调整控件，正式播放严格不显示。 */
  editorMode?: boolean;
  /** 编辑器调整当前帧的放大与取景；只应更新当前草稿，不写数据库。 */
  onFramingChange?: (itemIndex: number, patch: Partial<FlashbackFraming>) => void;
  /** 编辑器预览中切换节奏时同步回草稿的默认预设。 */
  onPresetChange?: (preset: FlashbackPreset) => void;
}

const WHITE_FLASH_MS = 320;

/**
 * Special Memory 全屏闪回。
 * 正式模式只保留左上角记忆标题与右上角幕数/跳过，图像始终铺满整个屏幕。
 * 放大和取景位置在编辑器中逐帧调整与预览，清晰度不足时由 cover 放大铺满。
 */
export function FlashbackOverlay({
  title,
  travelDate,
  locationLabel,
  config,
  reducedMotion,
  onComplete,
  editorMode = false,
  onFramingChange,
  onPresetChange,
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
  const [isPaused, setIsPaused] = useState(editorMode);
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
    if (completedRef.current) return;
    completedRef.current = true;
    clearTimers();
    onCompleteRef.current();
  }, [clearTimers]);

  const finishWithTransition = useCallback(() => {
    if (completedRef.current) return;
    clearTimers();
    if (editorMode || reducedMotion) {
      if (editorMode) {
        setIsPaused(true);
        return;
      }
      finishImmediately();
      return;
    }
    setIsFlashingOut(true);
    exitTimerRef.current = setTimeout(finishImmediately, WHITE_FLASH_MS);
  }, [clearTimers, editorMode, finishImmediately, reducedMotion]);

  const validEntries = useMemo(
    () =>
      rawItems
        .map((item, originalIndex) => ({ item, originalIndex }))
        .filter((entry) => !failedIndices.has(entry.originalIndex)),
    [rawItems, failedIndices]
  );

  useEffect(() => {
    if (validEntries.length === 0) finishImmediately();
  }, [validEntries.length, finishImmediately]);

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
      } else if (editorMode) {
        setIsPaused(true);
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
    editorMode,
    finishWithTransition,
  ]);

  useEffect(() => clearTimers, [clearTimers]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishImmediately();
        return;
      }
      if (!editorMode) return;
      if (event.key === ' ') {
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
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editorMode, finishImmediately, validEntries.length]);

  const handleImageError = useCallback((originalIndex: number) => {
    setFailedIndices((prev) => {
      if (prev.has(originalIndex)) return prev;
      const next = new Set(prev);
      next.add(originalIndex);
      return next;
    });
    setPlayNonce((n) => n + 1);
  }, []);

  if (!currentEntry) return null;

  const counterText = `${String(safeIndex + 1).padStart(2, '0')} / ${String(
    validEntries.length
  ).padStart(2, '0')}`;
  const framing = normalizeFlashbackFraming({
    zoom: currentEntry.item.zoom,
    focusX: currentEntry.item.focusX,
    focusY: currentEntry.item.focusY,
  });
  const animateFrame = !reducedMotion && !isPaused;
  const durationStyle = { '--fb-duration': `${currentDurationMs}ms` } as CSSProperties;
  const imageStyle = {
    ...durationStyle,
    '--fb-zoom': framing.zoom,
    '--fb-focus-x': `${framing.focusX}%`,
    '--fb-focus-y': `${framing.focusY}%`,
    objectPosition: `${framing.focusX}% ${framing.focusY}%`,
    transformOrigin: `${framing.focusX}% ${framing.focusY}%`,
    ...(animateFrame ? {} : { transform: `scale(${framing.zoom})` }),
  } as CSSProperties;
  const updateFraming = (patch: Partial<FlashbackFraming>) => {
    onFramingChange?.(currentEntry.originalIndex, patch);
  };

  return (
    <div
      className={`${styles.overlay} ${isFlashingOut ? styles.overlayExiting : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 回忆闪回`}
      data-testid="flashback-overlay"
      data-mode={editorMode ? 'editor-preview' : 'public'}
    >
      <div className={styles.fullscreenStage} aria-hidden="true">
        <img
          key={`full-${currentEntry.originalIndex}-${playNonce}-${preset}`}
          src={currentEntry.item.url}
          alt={currentEntry.item.caption?.trim() || `${title} 第 ${safeIndex + 1} 幕`}
          className={`${styles.frameImg} ${
            animateFrame ? styles.frameImgAnimated : styles.frameImgStatic
          }`}
          style={imageStyle}
          draggable={false}
          onError={() => handleImageError(currentEntry.originalIndex)}
          data-testid="flashback-fullscreen-image"
          data-zoom={framing.zoom}
          data-focus-x={framing.focusX}
          data-focus-y={framing.focusY}
        />
        <div className={styles.fullscreenScrim} />
      </div>

      <header className={styles.topBar} data-account-avoid data-testid="flashback-top-left">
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
      </header>

      <div className={styles.topActions} data-account-avoid data-testid="flashback-top-right">
        {editorMode ? <span className={styles.editorPreviewTag}>编辑器预览</span> : null}
        <span className={styles.counter} aria-live="polite">
          {counterText}
        </span>
        <button type="button" className={styles.skipBtn} onClick={finishImmediately}>
          {editorMode ? '退出预览 (Esc)' : '跳过回忆 (Esc)'}
        </button>
      </div>

      {editorMode ? (
        <div
          className={styles.editorDock}
          data-testid="flashback-editor-controls"
          data-account-avoid
        >
          <div className={styles.editorDockTop}>
            <span className={styles.editorDockHint}>
              全屏预览 · 调整当前帧后保存手记生效
            </span>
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
                aria-label={isPaused ? '继续预览' : '暂停预览'}
                onClick={() => setIsPaused((prev) => !prev)}
                data-testid="flashback-preview-play-toggle"
              >
                {isPaused ? '播放预览' : '暂停预览'}
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                aria-label="下一幕"
                disabled={safeIndex + 1 >= validEntries.length}
                onClick={() => {
                  setActiveIndex((prev) => Math.min(validEntries.length - 1, prev + 1));
                  setPlayNonce((n) => n + 1);
                }}
              >
                ›
              </button>
            </div>
          </div>

          <div className={styles.progressTrack} aria-label="闪回进度">
            {validEntries.map((entry, idx) => {
              const active = idx === safeIndex;
              return (
                <button
                  key={`preview-seg-${entry.originalIndex}`}
                  type="button"
                  className={styles.progressSegment}
                  aria-label={`预览第 ${idx + 1} 幕`}
                  onClick={() => {
                    setActiveIndex(idx);
                    setPlayNonce((n) => n + 1);
                  }}
                >
                  <span className={styles.progressRail} style={durationStyle}>
                    <span
                      className={`${styles.progressFill} ${
                        active ? styles.progressFillDone : ''
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          <div className={styles.editorFramingGrid}>
            <label className={styles.editorRange}>
              <span>放大</span>
              <input
                type="range"
                min={MIN_FLASHBACK_ZOOM}
                max={MAX_FLASHBACK_ZOOM}
                step={0.05}
                value={framing.zoom}
                onChange={(event) => updateFraming({ zoom: Number(event.target.value) })}
                data-testid="flashback-preview-zoom"
              />
              <output>{framing.zoom.toFixed(2)}×</output>
            </label>
            <label className={styles.editorRange}>
              <span>横向取景</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={framing.focusX}
                onChange={(event) => updateFraming({ focusX: Number(event.target.value) })}
                data-testid="flashback-preview-focus-x"
              />
              <output>{framing.focusX}%</output>
            </label>
            <label className={styles.editorRange}>
              <span>纵向取景</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={framing.focusY}
                onChange={(event) => updateFraming({ focusY: Number(event.target.value) })}
                data-testid="flashback-preview-focus-y"
              />
              <output>{framing.focusY}%</output>
            </label>
          </div>

          <div className={styles.editorDockBottom}>
            <div className={styles.presetGroup} role="group" aria-label="闪回节奏">
              {FLASHBACK_PRESET_LIST.map((spec) => {
                const active = spec.id === preset;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    aria-pressed={active}
                    className={`${styles.presetBtn} ${active ? styles.presetBtnActive : ''}`}
                    onClick={() => {
                      setPreset(spec.id);
                      onPresetChange?.(spec.id);
                      setPlayNonce((n) => n + 1);
                    }}
                  >
                    {spec.label}
                  </button>
                );
              })}
            </div>
            <span className={styles.editorFrameMeta}>
              第 {safeIndex + 1} 幕 · {Math.round(currentDurationMs / 100) / 10}s
            </span>
          </div>
        </div>
      ) : null}

      <div
        className={`${styles.whiteFlash} ${isFlashingOut ? styles.whiteFlashOn : ''}`}
        aria-hidden="true"
      />
    </div>
  );
}
