import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export interface UseResizableWindowOptions {
  /** 窗口默认宽度（px） */
  defaultWidth: number;
  /** 最小允许宽度（px） */
  minWidth?: number;
  /** 最大允许宽度（px，默认按视口宽动态限制） */
  getMaxWidth?: (viewportWidth: number) => number;
  /** 是否处于桌面端可用模式（移动端自动禁用左右拖动调宽，保留原有触摸交互） */
  enabled?: boolean;
  /** 窗口右侧留白（px，用于锚定右缘） */
  rightInset?: number;
  /** 窗口上下留白（px，用于计算约 80% 面积的伪全屏尺寸） */
  verticalInset?: number;
}

export interface ResizableWindowController {
  /** 当前应应用到窗口容器的宽度（px） */
  widthPx: number;
  /** 当前是否处于约 80% 可视面积的伪全屏状态 */
  isPseudoFullscreen: boolean;
  /** 是否正在拖拽调节宽度（拖动时关闭 width transition 保证跟手零延迟） */
  isResizing: boolean;
  /** 绑定在左侧中央控制按钮上的 PointerDown 事件 */
  handlePointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  /** 绑定在左侧中央控制按钮上的 PointerMove 事件 */
  handlePointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  /** 绑定在左侧中央控制按钮上的 PointerUp / PointerCancel 事件 */
  handlePointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  /** 绑定在左侧中央控制按钮上的 DoubleClick 事件 */
  handleDoubleClick: () => void;
  /** 显式退出伪全屏并恢复进入前的窗口宽度 */
  exitPseudoFullscreen: () => void;
  /** 同步容器 style 所需的宽/高/定位样式（高度保持不变，绝不调用真全屏 API） */
  containerStyle: React.CSSProperties | undefined;
}

/** 约 80% 可视页面面积的伪全屏宽度计算（保持高度接近满屏，乘积约 0.80 × vw × vh） */
function computePseudoFullscreenWidth(vw: number, vh: number, rightInset: number, verticalInset: number): number {
  const usableHeight = Math.max(320, vh - verticalInset * 2);
  const targetArea = vw * vh * 0.8;
  const computedWidth = Math.round(targetArea / usableHeight);
  return Math.max(360, Math.min(vw - rightInset * 2, computedWidth));
}

function defaultMaxWidth(vw: number): number {
  return Math.max(420, Math.min(vw - 48, Math.round(vw * 0.88)));
}

/**
 * 可复用的右侧悬浮窗口宽度拖动 + 双击伪全屏 Hook
 * - 旅图橱窗与右侧照片介绍栏各自独立调用，状态 100% 隔离互不污染
 * - 支持左侧中央控制点左右拖动调宽（右缘锚定：向左拖变宽，向右拖变窄）
 * - 支持连续双击进入/退出约 80% 可视面积的伪全屏（严禁调用 requestFullscreen）
 * - 严格区分拖动（移动 > 5px）与双击，拖动绝不误触发双击或关闭窗口
 */
export function useResizableWindow(
  options: UseResizableWindowOptions
): ResizableWindowController {
  const {
    defaultWidth,
    minWidth = 300,
    getMaxWidth = defaultMaxWidth,
    enabled = true,
    rightInset = 18,
    verticalInset = 18,
  } = options;

  const [widthPx, setWidthPx] = useState<number>(defaultWidth);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const savedWidthBeforeFsRef = useRef<number>(defaultWidth);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    moved: boolean;
  } | null>(null);
  const suppressNextDblClickRef = useRef(false);

  // 视口缩小时自动钳制宽度，防止窗口跑出屏幕或无法操作
  useEffect(() => {
    if (!enabled) return;
    const handleResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (isPseudoFullscreen) {
        setWidthPx(computePseudoFullscreenWidth(vw, vh, rightInset, verticalInset));
      } else {
        const maxW = getMaxWidth(vw);
        setWidthPx((prev) => Math.max(minWidth, Math.min(maxW, prev)));
      }
    };
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, [enabled, isPseudoFullscreen, getMaxWidth, minWidth, rightInset, verticalInset]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0) {
        return;
      }
      event.stopPropagation();
      const target = event.currentTarget;
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // 某些测试环境可能不支持 pointer capture，静默降级
      }
      dragStateRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth: widthPx,
        moved: false,
      };
      suppressNextDblClickRef.current = false;
      setIsResizing(true);
    },
    [enabled, widthPx]
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragStateRef.current;
      if (!enabled || !drag || drag.pointerId !== event.pointerId) {
        return;
      }
      event.stopPropagation();
      const dx = event.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) > 5) {
        drag.moved = true;
        suppressNextDblClickRef.current = true;
        // 拖动一旦生效即退出伪全屏标记，按实际拖动宽度自由定位
        if (isPseudoFullscreen) {
          setIsPseudoFullscreen(false);
        }
      }
      if (!drag.moved) {
        return;
      }
      const vw = window.innerWidth;
      const maxW = getMaxWidth(vw);
      // 窗口锚定右缘：向左拖动（dx < 0）宽度增加，向右拖动（dx > 0）宽度减小
      const nextWidth = Math.round(
        Math.max(minWidth, Math.min(maxW, drag.startWidth - dx))
      );
      setWidthPx(nextWidth);
    },
    [enabled, getMaxWidth, minWidth, isPseudoFullscreen]
  );

  const handlePointerUp = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    const target = event.currentTarget;
    try {
      if (target.hasPointerCapture(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 忽略释放异常
    }
    if (drag.moved) {
      suppressNextDblClickRef.current = true;
      setTimeout(() => {
        suppressNextDblClickRef.current = false;
      }, 280);
    }
    dragStateRef.current = null;
    setIsResizing(false);
  }, []);

  const handleDoubleClick = useCallback(() => {
    if (!enabled) {
      return;
    }
    if (suppressNextDblClickRef.current) {
      suppressNextDblClickRef.current = false;
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!isPseudoFullscreen) {
      savedWidthBeforeFsRef.current = widthPx;
      const fsWidth = computePseudoFullscreenWidth(vw, vh, rightInset, verticalInset);
      setWidthPx(fsWidth);
      setIsPseudoFullscreen(true);
    } else {
      const maxW = getMaxWidth(vw);
      const restore = Math.max(
        minWidth,
        Math.min(maxW, savedWidthBeforeFsRef.current || defaultWidth)
      );
      setWidthPx(restore);
      setIsPseudoFullscreen(false);
    }
  }, [
    enabled,
    isPseudoFullscreen,
    widthPx,
    rightInset,
    verticalInset,
    getMaxWidth,
    minWidth,
    defaultWidth,
  ]);

  const exitPseudoFullscreen = useCallback(() => {
    if (!isPseudoFullscreen) return;
    const vw = window.innerWidth;
    const maxW = getMaxWidth(vw);
    setWidthPx(
      Math.max(minWidth, Math.min(maxW, savedWidthBeforeFsRef.current || defaultWidth))
    );
    setIsPseudoFullscreen(false);
  }, [isPseudoFullscreen, getMaxWidth, minWidth, defaultWidth]);

  const containerStyle: React.CSSProperties | undefined = enabled
    ? {
        width: `${widthPx}px`,
        ...(isResizing ? { transition: 'none' } : {}),
        ...(isPseudoFullscreen ? { zIndex: 860 } : {}),
      }
    : undefined;

  return {
    widthPx,
    isPseudoFullscreen,
    isResizing,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleDoubleClick,
    exitPseudoFullscreen,
    containerStyle,
  };
}
