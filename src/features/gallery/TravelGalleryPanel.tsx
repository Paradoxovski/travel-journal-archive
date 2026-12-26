import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useResizableWindow } from '../../hooks/useResizableWindow';
import { ImageLikeButton } from '../engagement/ImageLikeButton';
import { useMediaLikes } from '../engagement/useMediaLikes';
import type { PublicGalleryPhoto } from '../../types/domain';
import styles from './TravelGalleryPanel.module.css';

export interface GalleryScrollMemory {
  desktopTop: number;
  mobileLeft: number;
  activeIndex: number;
}

export interface TravelGalleryPanelProps {
  /** 是否可见（进入档案馆且未打开地点详情时展示） */
  open: boolean;
  /** 是否为窄屏移动端 */
  isMobile: boolean;
  /** 是否收起为侧边/底部纤细书签胶囊（默认 true） */
  collapsed: boolean;
  /** 是否处于桌面窄屏因左侧菜单打开而暂时退让 */
  tempHidden?: boolean;
  /** 仅移动端：存在左上角区域面包屑时下移避让长面包屑 */
  mobileBelowBreadcrumb?: boolean;
  /** 真实公开照片集合（严格不含地点文字） */
  photos: readonly PublicGalleryPhoto[];
  /** 面板容器 ref（同步至挂卡避让系统） */
  panelRef?: RefObject<HTMLElement | null>;
  /** 跨状态记忆的滚动进度 */
  scrollMemoryRef: React.MutableRefObject<GalleryScrollMemory>;
  onToggleCollapse: () => void;
  /** 点击某张带真实 locationId 的照片触发地球飞行与地点揭晓 */
  onRevealPhoto: (photo: PublicGalleryPhoto) => void;
}

type GalleryLayoutMode = 'compact' | 'balanced' | 'wide' | 'gallery';

function computeGalleryLayoutMode(widthPx: number): GalleryLayoutMode {
  if (widthPx >= 1080) return 'gallery';
  if (widthPx >= 800) return 'wide';
  if (widthPx >= 520) return 'balanced';
  return 'compact';
}

interface LookbookBlock {
  kind: 'hero' | 'pair' | 'cinema' | 'square';
  items: Array<{ photo: PublicGalleryPhoto; index: number }>;
}

function buildEditorialBlocks(
  photos: readonly PublicGalleryPhoto[]
): LookbookBlock[] {
  const blocks: LookbookBlock[] = [];
  let cursor = 0;
  let pattern = 0;

  while (cursor < photos.length) {
    const remaining = photos.length - cursor;
    const mod = pattern % 4;
    if (mod === 1 && remaining >= 2) {
      blocks.push({
        kind: 'pair',
        items: [
          { photo: photos[cursor], index: cursor },
          { photo: photos[cursor + 1], index: cursor + 1 },
        ],
      });
      cursor += 2;
    } else if (mod === 0) {
      blocks.push({
        kind: 'hero',
        items: [{ photo: photos[cursor], index: cursor }],
      });
      cursor += 1;
    } else if (mod === 2) {
      blocks.push({
        kind: 'cinema',
        items: [{ photo: photos[cursor], index: cursor }],
      });
      cursor += 1;
    } else {
      blocks.push({
        kind: 'square',
        items: [{ photo: photos[cursor], index: cursor }],
      });
      cursor += 1;
    }
    pattern += 1;
  }

  return blocks;
}

/** 桌面端与移动端匀速丝滑流动速度（px/s） */
const DESKTOP_FLOW_SPEED = 24;
const MOBILE_FLOW_SPEED = 18;
/** 滚轮微调后的短暂缓冲恢复时长（毫秒） */
const WHEEL_RESUME_DELAY_MS = 450;
/** 收起态按钮旁轮播缩略图停留与淡出时长（毫秒） */
const TEASER_HOLD_MS = 3200;
const TEASER_FADE_MS = 700;
/** 单击打开橱窗后，同一位置二次按下仍判定为“连续双击”的时间窗（毫秒） */
const TEASER_DOUBLE_PRESS_WINDOW_MS = 420;
const TEASER_DOUBLE_PRESS_TOLERANCE_PX = 16;
/** 收起态轮播图上下滑动触发换图的位移阈值（px） */
const TEASER_SWIPE_TRIGGER_PX = 18;
/** 收起态滚轮换图节流（毫秒） */
const TEASER_WHEEL_COOLDOWN_MS = 420;
/** 与 Special 手记闪回帧完全同款的 Ken Burns 帧动画时长（毫秒，取闪回“影院”节奏首帧 1350ms） */
const TEASER_KEN_BURNS_MS = 1350;
/** 从轮播图单击展开橱窗并定位后，先停留再恢复自动流动的时长（毫秒） */
const GALLERY_CENTER_HOLD_MS = 1500;
/** 卡片位置解析/计数器更新的最小间隔（毫秒） */
const ACTIVE_INDEX_RESOLVE_INTERVAL_MS = 200;

interface TeaserDoublePressZone {
  photo: PublicGalleryPhoto;
  left: number;
  top: number;
  right: number;
  bottom: number;
  expiresAt: number;
}

interface TeaserGestureState {
  pointerId: number;
  startX: number;
  startY: number;
  swiped: boolean;
}

/**
 * 动态旅行画廊（Editorial Motion Lookbook）
 * - 默认收起：原有「旅图画廊」书签按钮旁持续轮播真实缩略图（渐显 → 停留 → 渐隐），点击按钮或照片均可打开橱窗
 * - 持续流畅自动流动：基于 GPU transform: translate3d 无缝双段循环轨道，绝不因鼠标悬停/移入/离开而停止！
 * - 仅主动按住上下拖动照片区域时暂停，内容 1:1 跟随鼠标，松开鼠标立即恢复自动播放（支持 pointer capture）
 * - 桌面端左侧中央控制点改为独立宽度调节把手：按住左右拖动调宽，连续双击进退约 80% 可视面积伪全屏
 */
export function TravelGalleryPanel({
  open,
  isMobile,
  collapsed,
  tempHidden = false,
  mobileBelowBreadcrumb = false,
  photos,
  panelRef,
  scrollMemoryRef,
  onToggleCollapse,
  onRevealPhoto,
}: TravelGalleryPanelProps) {
  const reducedMotion = useReducedMotion();
  const galleryPhotoIds = useMemo(
    () => photos.flatMap((photo) => photo.mediaId ? [photo.mediaId] : []),
    [photos]
  );
  const mediaLikes = useMediaLikes(galleryPhotoIds);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const firstSegmentRef = useRef<HTMLDivElement | null>(null);

  // 独立窗口宽度控制（与右侧照片介绍栏各自独立，绝不相互污染）
  const resizeCtrl = useResizableWindow({
    defaultWidth: 364,
    minWidth: 300,
    enabled: !isMobile,
    rightInset: 18,
    verticalInset: 18,
  });

  // 高频动画与拖拽状态全部放在 ref 中，绝不触发逐帧 React 重渲染导致顿挫
  const offsetRef = useRef(0);
  const activeIndexRef = useRef(0);
  const lastWheelAtRef = useRef(0);
  const userDraggingTrackRef = useRef(false);
  const dragTrackRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startOffset: number;
    moved: boolean;
  } | null>(null);
  const suppressPhotoClickRef = useRef(false);
  const lastCounterPushRef = useRef(0);
  /** 从轮播图点击居中后，自动流动恢复前的时间戳（performance.now 基准） */
  const holdUntilRef = useRef(0);

  const [autoPlayEnabled, setAutoPlayEnabled] = useState(true);
  const [activeIndex, setActiveIndex] = useState(
    () => Math.min(Math.max(0, scrollMemoryRef.current.activeIndex), Math.max(0, photos.length - 1))
  );
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [inspectPhoto, setInspectPhoto] = useState<PublicGalleryPhoto | null>(null);

  // 收起态按钮旁轮播照片状态（仅使用轻量缩略图 thumbUrl，预检成功后再渐显，杜绝破图）
  const [teaserIndex, setTeaserIndex] = useState(0);
  const [teaserPhase, setTeaserPhase] = useState<'in' | 'out'>('in');
  const [teaserLoaded, setTeaserLoaded] = useState(false);
  // 手动换图/交互后用于重置自动轮播计时
  const [teaserNudge, setTeaserNudge] = useState(0);
  // 手动换图（上下滑动/滚轮）时让新照片原地播放一次闪回同款帧动画
  const [teaserKbActive, setTeaserKbActive] = useState(false);
  const [teaserKbNonce, setTeaserKbNonce] = useState(0);

  // 轮播图交互：上下滑动/滚轮换图 / 单击立即居中打开橱窗 / 打开后同位置二次点击飞往地图地点
  const pendingCenterIndexRef = useRef<number | null>(null);
  const teaserGestureRef = useRef<TeaserGestureState | null>(null);
  const teaserSuppressClickRef = useRef(false);
  const teaserWheelAtRef = useRef(0);
  const teaserDoublePressZoneRef = useRef<TeaserDoublePressZone | null>(null);
  const teaserDoublePressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const teaserSwallowClickUntilRef = useRef(0);
  const onRevealPhotoRef = useRef(onRevealPhoto);
  onRevealPhotoRef.current = onRevealPhoto;

  useEffect(() => {
    return () => {
      if (teaserDoublePressTimerRef.current !== null) {
        clearTimeout(teaserDoublePressTimerRef.current);
        teaserDoublePressTimerRef.current = null;
      }
    };
  }, []);

  // 收起态轮播图“连续双击”热区：单击后橱窗已零延迟展开并替换了轮播图，
  // 若 0.42s 内同一位置再次按下，则在捕获阶段拦截误触并直接调用现有飞往地图/打开地点介绍栏链路
  useEffect(() => {
    const handlePointerDownCapture = (event: PointerEvent) => {
      const zone = teaserDoublePressZoneRef.current;
      if (!zone) return;
      if (performance.now() > zone.expiresAt) {
        teaserDoublePressZoneRef.current = null;
        return;
      }
      const inside =
        event.clientX >= zone.left - TEASER_DOUBLE_PRESS_TOLERANCE_PX &&
        event.clientX <= zone.right + TEASER_DOUBLE_PRESS_TOLERANCE_PX &&
        event.clientY >= zone.top - TEASER_DOUBLE_PRESS_TOLERANCE_PX &&
        event.clientY <= zone.bottom + TEASER_DOUBLE_PRESS_TOLERANCE_PX;
      if (!inside) {
        teaserDoublePressZoneRef.current = null;
        return;
      }
      teaserDoublePressZoneRef.current = null;
      if (teaserDoublePressTimerRef.current !== null) {
        clearTimeout(teaserDoublePressTimerRef.current);
        teaserDoublePressTimerRef.current = null;
      }
      teaserSwallowClickUntilRef.current = performance.now() + 360;
      event.preventDefault();
      event.stopPropagation();
      onRevealPhotoRef.current(zone.photo);
    };
    const handleClickCapture = (event: MouseEvent) => {
      if (performance.now() < teaserSwallowClickUntilRef.current) {
        teaserSwallowClickUntilRef.current = 0;
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('pointerdown', handlePointerDownCapture, true);
    window.addEventListener('click', handleClickCapture, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownCapture, true);
      window.removeEventListener('click', handleClickCapture, true);
    };
  }, []);

  /** 手动切换轮播图（上下滑动 / 滚轮）：换图后新照片原地播放一次闪回同款帧动画 */
  const triggerTeaserSwitch = useCallback(
    (dir: 1 | -1) => {
      if (photos.length < 2) return;
      setTeaserIndex((prev) => (prev + dir + photos.length) % photos.length);
      setTeaserPhase('in');
      setTeaserLoaded(false);
      setTeaserKbActive(true);
      setTeaserKbNonce((n) => n + 1);
      setTeaserNudge((n) => n + 1);
    },
    [photos.length]
  );

  /** 展开旅图橱窗并让指定照片位于橱窗视口正中央 */
  const openGalleryAtPhoto = useCallback(
    (index: number) => {
      pendingCenterIndexRef.current = index;
      scrollMemoryRef.current.activeIndex = index;
      activeIndexRef.current = index;
      setActiveIndex(index);
      onToggleCollapse();
    },
    [onToggleCollapse, scrollMemoryRef]
  );

  const handleTeaserClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (teaserSuppressClickRef.current || photos.length === 0) {
        return;
      }
      const index = teaserIndex % photos.length;
      const photo = photos[index];
      const rect = event.currentTarget.getBoundingClientRect();
      // 登记双击热区后立即展开橱窗（单击零延迟）
      if (teaserDoublePressTimerRef.current !== null) {
        clearTimeout(teaserDoublePressTimerRef.current);
      }
      teaserDoublePressZoneRef.current = {
        photo,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        expiresAt: performance.now() + TEASER_DOUBLE_PRESS_WINDOW_MS,
      };
      teaserDoublePressTimerRef.current = setTimeout(() => {
        teaserDoublePressTimerRef.current = null;
        teaserDoublePressZoneRef.current = null;
      }, TEASER_DOUBLE_PRESS_WINDOW_MS + 30);
      openGalleryAtPhoto(index);
    },
    [photos, teaserIndex, openGalleryAtPhoto]
  );

  const handleTeaserPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (photos.length === 0) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 兼容降级
      }
      teaserGestureRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        swiped: false,
      };
      // 按下即重置自动轮播停留，并恢复显现避免在淡出途中交互
      setTeaserPhase('in');
      setTeaserNudge((n) => n + 1);
    },
    [photos.length]
  );

  const handleTeaserPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const gesture = teaserGestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId || gesture.swiped) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (Math.abs(dy) <= TEASER_SWIPE_TRIGGER_PX || Math.abs(dy) <= Math.abs(dx)) {
        return;
      }
      gesture.swiped = true;
      teaserSuppressClickRef.current = true;
      // 上滑看下一张，下滑看上一张：像手动推进自动闪回一样，换图即播放闪回同款帧动画（不跟手位移、不滑入）
      triggerTeaserSwitch(dy < 0 ? 1 : -1);
    },
    [triggerTeaserSwitch]
  );

  const handleTeaserPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const gesture = teaserGestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      teaserGestureRef.current = null;
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // 忽略释放异常
      }
      if (gesture.swiped) {
        setTimeout(() => {
          teaserSuppressClickRef.current = false;
        }, 90);
      }
    },
    []
  );

  const handleTeaserWheel = useCallback(
    (event: React.WheelEvent<HTMLButtonElement>) => {
      const now = performance.now();
      if (
        now - teaserWheelAtRef.current < TEASER_WHEEL_COOLDOWN_MS ||
        Math.abs(event.deltaY) < 4
      ) {
        return;
      }
      teaserWheelAtRef.current = now;
      triggerTeaserSwitch(event.deltaY > 0 ? 1 : -1);
    },
    [triggerTeaserSwitch]
  );

  const blocks = useMemo(() => buildEditorialBlocks(photos), [photos]);
  const layoutMode: GalleryLayoutMode = isMobile
    ? 'compact'
    : computeGalleryLayoutMode(resizeCtrl.widthPx);
  const shouldLoop = photos.length >= 2;
  const isVisible = open && !tempHidden && photos.length > 0;
  const isTrackPlaying =
    isVisible && !collapsed && autoPlayEnabled && !reducedMotion && photos.length >= 2 && inspectPhoto === null;

  // 按真实卡片中心位置（跨首尾无缝折返周期取最近）解析当前位于视口正中的照片下标，
  // 避免原先按轨道像素比例线性换算导致的页头计数器错位（各照片画幅高度并不相等）
  const resolveCenteredIndex = useCallback((): number | null => {
    const track = trackRef.current;
    const seg = firstSegmentRef.current;
    const viewport = track?.parentElement;
    if (!track || !seg || !viewport || photos.length === 0) return null;
    const period = isMobile ? seg.scrollWidth + 10 : seg.scrollHeight + 12;
    if (period <= 0) return null;
    const v = viewport.getBoundingClientRect();
    const vCenter = isMobile ? v.left + v.width / 2 : v.top + v.height / 2;
    const cards = seg.querySelectorAll<HTMLElement>('[data-photo-index]');
    let bestIdx: number | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < cards.length; i += 1) {
      const rect = cards[i].getBoundingClientRect();
      const center = isMobile ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
      let delta = center - vCenter;
      delta = (((delta + period / 2) % period) + period) % period - period / 2;
      const dist = Math.abs(delta);
      if (dist < bestDist) {
        const attr = cards[i].getAttribute('data-photo-index');
        const idx = attr === null ? NaN : Number(attr);
        if (!Number.isNaN(idx)) {
          bestIdx = idx;
          bestDist = dist;
        }
      }
    }
    return bestIdx;
  }, [isMobile, photos.length]);

  // 将当前 offset 写入 GPU translate3d 轨道（无缝折返）
  const applyTrackOffset = useCallback(
    (rawOffset: number) => {
      const track = trackRef.current;
      const seg = firstSegmentRef.current;
      if (!track) return;

      let next = rawOffset;
      if (seg) {
        const loopSize = isMobile ? seg.scrollWidth + 10 : seg.scrollHeight + 12;
        if (shouldLoop && loopSize > 0) {
          while (next >= loopSize) next -= loopSize;
          while (next < 0) next += loopSize;
        } else if (!shouldLoop) {
          next = 0;
        }
      }

      offsetRef.current = next;
      if (isMobile) {
        scrollMemoryRef.current.mobileLeft = next;
        track.style.transform = `translate3d(${(-next).toFixed(2)}px, 0, 0)`;
      } else {
        scrollMemoryRef.current.desktopTop = next;
        track.style.transform = `translate3d(0, ${(-next).toFixed(2)}px, 0)`;
      }

      if (seg) {
        const now = performance.now();
        if (now - lastCounterPushRef.current > ACTIVE_INDEX_RESOLVE_INTERVAL_MS) {
          lastCounterPushRef.current = now;
          const idx = resolveCenteredIndex();
          if (idx !== null && idx !== activeIndexRef.current) {
            activeIndexRef.current = idx;
            scrollMemoryRef.current.activeIndex = idx;
            setActiveIndex(idx);
          }
        }
      }
    },
    [isMobile, shouldLoop, scrollMemoryRef, resolveCenteredIndex]
  );

  // 计算让指定照片位于橱窗视口正中央所需的轨道偏移
  const computeCenterOffset = useCallback(
    (photoIndex: number): number | null => {
      const track = trackRef.current;
      const seg = firstSegmentRef.current;
      const viewport = track?.parentElement;
      const card = seg?.querySelector<HTMLElement>(
        `[data-photo-index="${photoIndex}"]`
      );
      if (!track || !viewport || !card) return null;
      const t = track.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      const v = viewport.getBoundingClientRect();
      return isMobile
        ? c.left - t.left + c.width / 2 - v.width / 2
        : c.top - t.top + c.height / 2 - v.height / 2;
    },
    [isMobile]
  );

  // 打开或返回橱窗时：若由轮播图点击触发则居中对应照片，否则还原上次记忆的轨道偏移
  useEffect(() => {
    if (!isVisible || collapsed) {
      return;
    }
    const saved = isMobile
      ? scrollMemoryRef.current.mobileLeft
      : scrollMemoryRef.current.desktopTop;
    const raf = requestAnimationFrame(() => {
      const pending = pendingCenterIndexRef.current;
      if (pending !== null) {
        pendingCenterIndexRef.current = null;
        const centered = computeCenterOffset(pending);
        applyTrackOffset(centered ?? saved);
        // 先用约 1.5 秒停留在所选照片上，再恢复缓慢自动流动
        holdUntilRef.current = performance.now() + GALLERY_CENTER_HOLD_MS;
        lastCounterPushRef.current = performance.now();
        return;
      }
      applyTrackOffset(saved);
    });
    return () => cancelAnimationFrame(raf);
  }, [isVisible, collapsed, isMobile, layoutMode, scrollMemoryRef, applyTrackOffset, computeCenterOffset]);

  // 收起态按钮旁边真实照片持续渐显 → 停留 → 渐隐轮播（手势拖动/过场期间暂停）
  useEffect(() => {
    if (!isVisible || !collapsed || photos.length === 0) {
      return;
    }
    if (photos.length === 1) {
      setTeaserPhase('in');
      return;
    }
    if (reducedMotion) {
      setTeaserPhase('in');
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleCycle = () => {
      timer = setTimeout(() => {
        if (cancelled) return;
        setTeaserPhase('out');
        timer = setTimeout(() => {
          if (cancelled) return;
          setTeaserIndex((prev) => (prev + 1) % photos.length);
          setTeaserKbActive(false);
          setTeaserLoaded(false);
          setTeaserPhase('in');
          scheduleCycle();
        }, TEASER_FADE_MS);
      }, TEASER_HOLD_MS);
    };

    setTeaserPhase('in');
    scheduleCycle();

    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [isVisible, collapsed, photos.length, reducedMotion, teaserNudge]);

  // 持续丝滑自动流动播放循环（严禁因 hover / mouseenter 停止！仅主动拖动时暂停、松开即恢复）
  useEffect(() => {
    if (!isTrackPlaying) {
      return;
    }

    let rafId: number | null = null;
    let lastNow = performance.now();

    const step = (now: number) => {
      const dt = Math.min(Math.max((now - lastNow) / 1000, 0), 0.064);
      lastNow = now;

      const pausedByDrag = userDraggingTrackRef.current;
      const pausedByWheel = now - lastWheelAtRef.current < WHEEL_RESUME_DELAY_MS;
      const pausedByHold = now < holdUntilRef.current;

      if (!document.hidden && !pausedByDrag && !pausedByWheel && !pausedByHold) {
        const speed = isMobile ? MOBILE_FLOW_SPEED : DESKTOP_FLOW_SPEED;
        applyTrackOffset(offsetRef.current + speed * dt);
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isTrackPlaying, isMobile, applyTrackOffset]);

  // 清理揭晓高亮态
  useEffect(() => {
    if (!revealingId) return;
    const t = setTimeout(() => setRevealingId(null), 520);
    return () => clearTimeout(t);
  }, [revealingId]);

  // 无定位照片静赏浮层 Esc 关闭；伪全屏状态 Esc 还原
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (inspectPhoto) {
          setInspectPhoto(null);
        } else if (isVisible && !collapsed && resizeCtrl.isPseudoFullscreen) {
          resizeCtrl.exitPseudoFullscreen();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectPhoto, isVisible, collapsed, resizeCtrl]);

  // 主动上下拖动（桌面）/ 左右拖动（移动）照片流动区域：按下暂停、跟随手势、松开立即恢复
  // 注意：仅在位移超过 6px 确认进入拖动后才 setPointerCapture，避免拦截子照片按钮的普通 click 事件！
  const handleTrackPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 && event.pointerType === 'mouse') {
        return;
      }
      dragTrackRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startOffset: offsetRef.current,
        moved: false,
      };
      userDraggingTrackRef.current = true;
      suppressPhotoClickRef.current = false;
      holdUntilRef.current = 0;
    },
    []
  );

  const handleTrackPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragTrackRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 6) {
        drag.moved = true;
        suppressPhotoClickRef.current = true;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 兼容降级
        }
      }
      if (!drag.moved) {
        return;
      }
      // 直接操控直觉：向上拖（dy < 0）内容向上滚动（offset 增大），向下拖内容向下滚动
      const delta = isMobile ? -dx : -dy;
      applyTrackOffset(drag.startOffset + delta);
    },
    [isMobile, applyTrackOffset]
  );

  const handleTrackPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragTrackRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      const el = event.currentTarget;
      try {
        if (el.hasPointerCapture(event.pointerId)) {
          el.releasePointerCapture(event.pointerId);
        }
      } catch {
        // 忽略释放异常
      }
      if (drag.moved) {
        suppressPhotoClickRef.current = true;
        setTimeout(() => {
          suppressPhotoClickRef.current = false;
        }, 120);
      }
      dragTrackRef.current = null;
      // 松开鼠标立即恢复自动播放！
      userDraggingTrackRef.current = false;
    },
    []
  );

  const handleTrackWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      lastWheelAtRef.current = performance.now();
      holdUntilRef.current = 0;
      const delta = isMobile
        ? (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY)
        : event.deltaY;
      applyTrackOffset(offsetRef.current + delta * 0.85);
    },
    [isMobile, applyTrackOffset]
  );

  const handlePhotoActivate = useCallback(
    (photo: PublicGalleryPhoto, index: number) => {
      if (suppressPhotoClickRef.current) {
        return;
      }
      scrollMemoryRef.current.activeIndex = index;
      activeIndexRef.current = index;
      setActiveIndex(index);

      if (!photo.locationId) {
        setInspectPhoto(photo);
        return;
      }
      setRevealingId(photo.id);
      onRevealPhoto(photo);
    },
    [onRevealPhoto, scrollMemoryRef]
  );

  if (photos.length === 0) {
    return null;
  }

  // ================= 收起态：保留原有按钮设计 + 旁边持续渐显/渐隐真实照片轮播 =================
  if (collapsed) {
    const activeTeaser = photos[teaserIndex % photos.length];
    const activeTeaserUrl = activeTeaser.thumbUrl || activeTeaser.storageUrl;
    // 预加载上一张/下一张缩略图，确保滑动换图时新照片的闪回帧动画即时开始
    const preloadTeasers =
      photos.length >= 2
        ? [
            photos[(teaserIndex + 1) % photos.length],
            photos[(teaserIndex - 1 + photos.length) % photos.length],
          ].filter(
            (item, idx, arr) =>
              item.id !== activeTeaser.id &&
              arr.findIndex((other) => other.id === item.id) === idx
          )
        : [];
    const teaserCardVisible = teaserPhase === 'in' && (teaserLoaded || teaserKbActive);
    return (
      <div
        ref={panelRef as RefObject<HTMLDivElement | null> | undefined}
        className={`${isMobile ? styles.mobileCollapsedGroup : styles.desktopCollapsedGroup} ${
          isMobile && mobileBelowBreadcrumb ? styles.mobileCollapsedBelowBreadcrumb : ''
        } ${isVisible ? styles.tabVisible : styles.tabHidden}`}
        aria-hidden={!isVisible}
        data-testid="travel-gallery-collapsed-group"
        data-account-avoid
      >
        {/* 按钮旁轮播照片：上下滑动/滚轮换图，新照片原地播放与 Special 手记闪回帧完全同款的淡入 + 缓慢缩放动画；单击立即居中打开橱窗，同位置再点一次飞往地图 */}
        {activeTeaserUrl ? (
          <button
            type="button"
            className={`${isMobile ? styles.mobileTeaserCard : styles.desktopTeaserCard} ${
              teaserCardVisible ? styles.teaserVisible : styles.teaserFading
            }`}
            aria-label="旅图画廊精选预览：上下滑动换图，单击定位到橱窗，连续双击飞往地图地点"
            title="上下滑动换图 · 单击在橱窗中定位 · 双击飞往地图"
            onClick={handleTeaserClick}
            onPointerDown={handleTeaserPointerDown}
            onPointerMove={handleTeaserPointerMove}
            onPointerUp={handleTeaserPointerEnd}
            onPointerCancel={handleTeaserPointerEnd}
            onWheel={handleTeaserWheel}
            data-testid="travel-gallery-teaser-photo"
            data-teaser-photo-id={activeTeaser.id}
          >
            <span className={styles.teaserViewport} aria-hidden="true">
              <img
                key={`${activeTeaser.id}-${teaserKbActive ? `kb-${teaserKbNonce}` : 'auto'}`}
                className={`${styles.teaserImg} ${
                  teaserKbActive && !reducedMotion ? styles.teaserImgKenBurns : ''
                }`}
                style={
                  teaserKbActive && !reducedMotion
                    ? ({ '--teaser-kb-duration': `${TEASER_KEN_BURNS_MS}ms` } as CSSProperties)
                    : undefined
                }
                src={activeTeaserUrl}
                alt="旅图画廊精选预览"
                loading="eager"
                decoding="async"
                draggable={false}
                onLoad={() => setTeaserLoaded(true)}
                onError={() => {
                  setTeaserLoaded(false);
                  setTeaserKbActive(false);
                }}
              />
              {preloadTeasers.map((item) => (
                <img
                  key={`teaser-preload-${item.id}`}
                  className={styles.teaserPreload}
                  src={item.thumbUrl || item.storageUrl}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
              ))}
            </span>
          </button>
        ) : null}

        <button
          type="button"
          className={isMobile ? styles.mobileCollapsedPill : styles.desktopCollapsedTab}
          aria-label="展开动态旅行画廊"
          onClick={onToggleCollapse}
          data-testid="travel-gallery-expand-btn"
        >
          <span className={styles.tabDot} aria-hidden="true" />
          <span>旅图画廊</span>
        </button>
      </div>
    );
  }

  const formatCounter = `${String(activeIndex + 1).padStart(2, '0')} / ${String(
    photos.length
  ).padStart(2, '0')}`;

  const renderPhotoCard = (
    photo: PublicGalleryPhoto,
    index: number,
    aspectClass: string,
    keySuffix: string
  ) => {
    const isRevealing = revealingId === photo.id;
    const isLocatable = Boolean(photo.locationId);
    const likeState = (photo.mediaId ? mediaLikes.states[photo.mediaId] : undefined) ?? {
      count: 0,
      likedByMe: false,
    };
    return (
      <div
        key={`${photo.id}-${keySuffix}`}
        className={`${styles.photoCardShell} ${aspectClass}`}
      >
        <button
          type="button"
          className={`${styles.photoCard} ${
            isRevealing ? styles.photoCardRevealing : ''
          }`}
          aria-label={
            isLocatable
              ? `查看馆藏旅行照片 ${index + 1}，点击揭晓拍摄地`
              : `静赏馆藏旅行照片 ${index + 1}`
          }
          onClick={() => handlePhotoActivate(photo, index)}
          data-testid="gallery-photo-card"
          data-photo-index={index}
          data-photo-id={photo.id}
          data-has-location={isLocatable ? 'true' : 'false'}
        >
          <img
            className={styles.photoImg}
            src={photo.storageUrl || photo.thumbUrl || '/fallback-cover.svg'}
            alt={`馆藏旅行摄影 ${index + 1}`}
            loading={index < 4 ? 'eager' : 'lazy'}
            decoding="async"
            draggable={false}
            onError={(e) => {
              const img = e.currentTarget;
              if (photo.thumbUrl && img.src !== photo.thumbUrl) {
                img.src = photo.thumbUrl;
                return;
              }
              if (!img.src.endsWith('/fallback-cover.svg')) {
                img.src = '/fallback-cover.svg';
              }
            }}
          />
          <div className={styles.photoVeil} aria-hidden="true" />
          {photo.isSpecial ? (
            <span className={styles.specialSpark} aria-hidden="true" title="特别馆藏" />
          ) : null}
          <span className={styles.revealChip} aria-hidden="true">
            {isRevealing
              ? '飞往拍摄坐标…'
              : isLocatable
                ? '揭晓拍摄地 →'
                : '静谧馆藏'}
          </span>
        </button>
        {photo.mediaId ? (
          <div className={styles.galleryLikeOverlay}>
            <ImageLikeButton
              variant="gallery"
              isolatePointer
              count={likeState.count}
              liked={likeState.likedByMe}
              pending={mediaLikes.pendingIds.has(photo.mediaId)}
              onToggle={() => {
                if (photo.mediaId) void mediaLikes.toggleLike(photo.mediaId);
              }}
            />
          </div>
        ) : null}
      </div>
    );
  };

  const renderDesktopSegment = (suffix: string) => {
    if (layoutMode !== 'compact') {
      const gridClass =
        layoutMode === 'gallery'
          ? styles.gridGallery
          : layoutMode === 'wide'
            ? styles.gridWide
            : styles.gridBalanced;
      return (
        <div
          ref={suffix === 'a' ? firstSegmentRef : undefined}
          className={`${styles.editorialGrid} ${gridClass}`}
          aria-hidden={suffix === 'b'}
          data-gallery-layout-segment={layoutMode}
        >
          {photos.map((photo, idx) => {
            // 不同列数下呈现真实的杂志跨栏节奏，而非单纯把同一张图拉大
            const isFeature =
              (layoutMode === 'balanced' && idx % 5 === 0) ||
              (layoutMode === 'wide' && idx % 6 === 0) ||
              (layoutMode === 'gallery' && idx % 7 === 0);
            const aspectClass = isFeature
              ? styles.aspectCinema
              : idx % 3 === 1
                ? styles.aspectPortrait
                : styles.aspectHero;
            return (
              <div
                key={`${suffix}-${layoutMode}-${photo.id}-${idx}`}
                className={`${styles.gridItem} ${isFeature ? styles.gridSpan2 : ''}`}
              >
                {renderPhotoCard(photo, idx, aspectClass, `${suffix}-g-${idx}`)}
              </div>
            );
          })}
        </div>
      );
    }

    return (
      <div
        ref={suffix === 'a' ? firstSegmentRef : undefined}
        className={styles.editorialSegment}
        aria-hidden={suffix === 'b'}
        data-gallery-layout-segment="compact"
      >
        {blocks.map((block, bIdx) => {
          if (block.kind === 'pair') {
            return (
              <div key={`${suffix}-pair-${bIdx}`} className={styles.pairRow}>
                <div className={styles.pairColTall}>
                  {renderPhotoCard(block.items[0].photo, block.items[0].index, styles.aspectPortrait, `${suffix}-p0`)}
                </div>
                <div className={styles.pairColOffset}>
                  {renderPhotoCard(block.items[1].photo, block.items[1].index, styles.aspectSoftTall, `${suffix}-p1`)}
                </div>
              </div>
            );
          }
          const item = block.items[0];
          const aspectClass =
            block.kind === 'hero'
              ? styles.aspectHero
              : block.kind === 'cinema'
                ? styles.aspectCinema
                : styles.aspectSquare;
          return (
            <div key={`${suffix}-${block.kind}-${bIdx}`} className={styles.singleRow}>
              {renderPhotoCard(item.photo, item.index, aspectClass, `${suffix}-s${bIdx}`)}
            </div>
          );
        })}
      </div>
    );
  };

  const renderMobileSegment = (suffix: string) => (
    <div
      ref={suffix === 'a' ? firstSegmentRef : undefined}
      className={styles.mobileSegment}
      aria-hidden={suffix === 'b'}
    >
      {photos.map((photo, idx) =>
        renderPhotoCard(
          photo,
          idx,
          idx % 2 === 0 ? styles.mobileWideCard : styles.mobileTallCard,
          `${suffix}-m${idx}`
        )
      )}
    </div>
  );

  return (
    <>
      <aside
        ref={panelRef}
        className={`${isMobile ? styles.mobileBar : styles.desktopPanel} ${
          isVisible ? styles.panelOpen : styles.panelClosed
        }`}
        style={!isMobile ? resizeCtrl.containerStyle : undefined}
        aria-label="动态旅行画廊"
        aria-hidden={!isVisible}
        data-testid="travel-gallery-panel"
        data-account-avoid
        data-layout-mode={layoutMode}
        data-pseudo-fullscreen={resizeCtrl.isPseudoFullscreen ? 'true' : 'false'}
      >
        {/* 桌面端左侧中央控制点：左右拖动自由调节宽度，双击进退约 80% 伪全屏（不关闭窗口） */}
        {!isMobile ? (
          <button
            type="button"
            className={styles.edgeResizeHandle}
            aria-label={
              resizeCtrl.isPseudoFullscreen
                ? '双击恢复旅图橱窗原宽度，或左右拖动调节宽度'
                : '左右拖动调节旅图橱窗宽度，双击进入约80%伪全屏'
            }
            title="左右拖动调宽 · 连续双击进退约 80% 伪全屏"
            onPointerDown={resizeCtrl.handlePointerDown}
            onPointerMove={resizeCtrl.handlePointerMove}
            onPointerUp={resizeCtrl.handlePointerUp}
            onPointerCancel={resizeCtrl.handlePointerUp}
            onDoubleClick={resizeCtrl.handleDoubleClick}
            data-testid="gallery-resize-handle"
          >
            <span className={styles.resizeGripBar} aria-hidden="true" />
          </button>
        ) : null}

        <header className={styles.header}>
          <div className={styles.headerTitleGroup}>
            <span className={styles.eyebrow}>TRAVEL GALLERY</span>
            <span className={styles.title}>旅图橱窗</span>
          </div>
          <div className={styles.headerActions}>
            <span className={styles.counter} aria-live="polite">
              {formatCounter}
            </span>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label={autoPlayEnabled ? '暂停画廊自动流动' : '恢复画廊自动流动'}
              title={autoPlayEnabled ? '暂停流动' : '继续流动'}
              aria-pressed={autoPlayEnabled}
              onClick={() => setAutoPlayEnabled((prev) => !prev)}
              data-testid="gallery-autoplay-toggle"
            >
              {autoPlayEnabled && !reducedMotion ? 'Ⅱ' : '▶'}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label="收起动态旅行画廊"
              title="收起画廊"
              onClick={() => {
                if (resizeCtrl.isPseudoFullscreen) {
                  resizeCtrl.exitPseudoFullscreen();
                }
                onToggleCollapse();
              }}
            >
              {isMobile ? '↓' : '×'}
            </button>
          </div>
        </header>

        {mediaLikes.error ? (
          <div className={styles.likeError} role="alert">
            {mediaLikes.error}
          </div>
        ) : null}

        {/* 纯 GPU translate3d 无缝流动轨道：hover 不停播，仅按住拖动时暂停、松开即恢复 */}
        <div
          className={isMobile ? styles.mobileViewport : styles.desktopViewport}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerEnd}
          onPointerCancel={handleTrackPointerEnd}
          onWheel={handleTrackWheel}
          data-testid="gallery-flow-viewport"
        >
          <div
            ref={trackRef}
            className={isMobile ? styles.mobileTrack : styles.desktopTrack}
          >
            {isMobile ? (
              <>
                {renderMobileSegment('a')}
                {shouldLoop ? renderMobileSegment('b') : null}
              </>
            ) : (
              <>
                {renderDesktopSegment('a')}
                {shouldLoop ? renderDesktopSegment('b') : null}
              </>
            )}
          </div>
        </div>

        {!isMobile ? (
          <footer className={styles.footer}>
            <span>馆藏实拍</span>
            <span className={styles.footerDot} aria-hidden="true" />
            <span>拖动暂停浏览 · 点击揭晓坐标</span>
          </footer>
        ) : null}
      </aside>

      {/* 无绑定地点照片的纯净静赏大图层（严禁伪造坐标） */}
      {inspectPhoto ? (
        <div
          className={styles.inspectBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="静谧馆藏照片预览"
          onClick={() => setInspectPhoto(null)}
        >
          <div className={styles.inspectCard} onClick={(e) => e.stopPropagation()}>
            <img
              className={styles.inspectImg}
              src={inspectPhoto.storageUrl || inspectPhoto.thumbUrl}
              alt="静谧馆藏摄影预览"
            />
            <div className={styles.inspectFooter}>
              <span>静谧馆藏 · 暂未关联拍摄坐标</span>
              <div className={styles.inspectActions}>
                {inspectPhoto.mediaId ? (
                  <ImageLikeButton
                    variant="dark"
                    count={mediaLikes.states[inspectPhoto.mediaId]?.count ?? 0}
                    liked={mediaLikes.states[inspectPhoto.mediaId]?.likedByMe ?? false}
                    pending={mediaLikes.pendingIds.has(inspectPhoto.mediaId)}
                    onToggle={() => {
                      if (inspectPhoto.mediaId) void mediaLikes.toggleLike(inspectPhoto.mediaId);
                    }}
                  />
                ) : null}
                <button
                  type="button"
                  className={styles.inspectCloseBtn}
                  onClick={() => setInspectPhoto(null)}
                >
                  返回画廊
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
