import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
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
  /** 是否收起为侧边/底部纤细书签胶囊 */
  collapsed: boolean;
  /** 是否处于桌面窄屏因左侧菜单打开而暂时退让 */
  tempHidden?: boolean;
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

/** 根据照片列表生成非对称杂志橱窗排版块（桌面端），零重复断点、少图也从容优雅 */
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

/** 桌面端亚像素慢漂目标速度（像素/秒）与移动端轻微引导速度 */
const DESKTOP_DRIFT_SPEED = 18;
const MOBILE_DRIFT_SPEED = 14;
/** 用户手动滑动/悬停结束后的静默等待时间（毫秒） */
const RESUME_IDLE_MS = 3800;

/**
 * 动态旅行画廊（Editorial Motion Lookbook）
 * - 默认状态严格保持「未知感」：绝不展示任何地点名称、国家、区域或经纬度
 * - 桌面端：右侧全高悬浮暗夜玻璃非对称杂志橱窗，支持平滑阻尼漂流、无缝循环与一键收起书签
 * - 移动端：底部抬升横向胶片画廊条（避开右下角 Netlify 徽标），原生触控防误触
 * - 点击任意关联照片：立即触发微光反馈、记忆浏览位置、联动地球飞抵真实坐标并揭晓地点档案
 */
export function TravelGalleryPanel({
  open,
  isMobile,
  collapsed,
  tempHidden = false,
  photos,
  panelRef,
  scrollMemoryRef,
  onToggleCollapse,
  onRevealPhoto,
}: TravelGalleryPanelProps) {
  const reducedMotion = useReducedMotion();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const firstSegmentRef = useRef<HTMLDivElement | null>(null);
  const pointerDragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const velocityFactorRef = useRef(0);
  const lastManualAtRef = useRef(0);
  const isHoveredRef = useRef(false);
  const isFocusingRef = useRef(false);
  const subPixelAccRef = useRef(0);

  const [autoPlayEnabled, setAutoPlayEnabled] = useState(true);
  const [activeIndex, setActiveIndex] = useState(
    () => Math.min(Math.max(0, scrollMemoryRef.current.activeIndex), Math.max(0, photos.length - 1))
  );
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [inspectPhoto, setInspectPhoto] = useState<PublicGalleryPhoto | null>(null);

  const blocks = useMemo(() => buildEditorialBlocks(photos), [photos]);
  // 照片 >= 2 张时渲染双段镜像用于无缝滚动折返
  const shouldLoop = photos.length >= 2;
  const isVisible = open && !tempHidden && photos.length > 0;

  // 回到画廊时丝滑恢复之前记忆的浏览位置（绝不从头重置）
  useEffect(() => {
    if (!isVisible || collapsed) {
      return;
    }
    const scroller = scrollContainerRef.current;
    if (!scroller) {
      return;
    }
    const targetTop = scrollMemoryRef.current.desktopTop;
    const targetLeft = scrollMemoryRef.current.mobileLeft;
    requestAnimationFrame(() => {
      if (isMobile) {
        scroller.scrollLeft = targetLeft;
      } else {
        scroller.scrollTop = targetTop;
      }
      subPixelAccRef.current = 0;
    });
  }, [isVisible, collapsed, isMobile, scrollMemoryRef]);

  // 清理揭晓高亮态
  useEffect(() => {
    if (!revealingId) {
      return;
    }
    const t = setTimeout(() => setRevealingId(null), 520);
    return () => clearTimeout(t);
  }, [revealingId]);

  // 无定位照片静赏浮层 Esc 关闭
  useEffect(() => {
    if (!inspectPhoto) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectPhoto(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectPhoto]);

  // 德芙级阻尼自动漂流循环（悬停/操作/隐藏/减少动态效果时平滑归零零开销）
  useEffect(() => {
    if (
      !isVisible ||
      collapsed ||
      !autoPlayEnabled ||
      reducedMotion ||
      photos.length < 2 ||
      inspectPhoto !== null
    ) {
      velocityFactorRef.current = 0;
      return;
    }

    let rafId: number | null = null;
    let lastNow = performance.now();

    const step = (now: number) => {
      const dt = Math.min(Math.max((now - lastNow) / 1000, 0), 0.08);
      lastNow = now;

      const scroller = scrollContainerRef.current;
      const seg = firstSegmentRef.current;

      const userActive =
        isHoveredRef.current ||
        isFocusingRef.current ||
        document.hidden ||
        now - lastManualAtRef.current < RESUME_IDLE_MS;

      const targetFactor = userActive ? 0 : 1;
      // 惯性阻尼过渡（约 320ms 平滑加减速，绝不生硬刹停）
      const blend = 1 - Math.exp(-dt * 7.5);
      velocityFactorRef.current += (targetFactor - velocityFactorRef.current) * blend;

      if (scroller && seg && velocityFactorRef.current > 0.01) {
        const speed = isMobile ? MOBILE_DRIFT_SPEED : DESKTOP_DRIFT_SPEED;
        subPixelAccRef.current += speed * dt * velocityFactorRef.current;
        const delta = Math.trunc(subPixelAccRef.current);
        if (delta !== 0) {
          subPixelAccRef.current -= delta;
          if (isMobile) {
            const loopWidth = seg.scrollWidth + 10;
            let next = scroller.scrollLeft + delta;
            if (shouldLoop && loopWidth > 0 && next >= loopWidth) {
              next -= loopWidth;
            }
            scroller.scrollLeft = next;
            scrollMemoryRef.current.mobileLeft = next;
          } else {
            const loopHeight = seg.scrollHeight + 12;
            let next = scroller.scrollTop + delta;
            if (shouldLoop && loopHeight > 0 && next >= loopHeight) {
              next -= loopHeight;
            }
            scroller.scrollTop = next;
            scrollMemoryRef.current.desktopTop = next;
          }
        }
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [
    isVisible,
    collapsed,
    autoPlayEnabled,
    reducedMotion,
    photos.length,
    inspectPhoto,
    isMobile,
    shouldLoop,
    scrollMemoryRef,
  ]);

  // 实时记录滚动位置与当前视野内主展帧序号
  const handleScroll = useCallback(() => {
    const scroller = scrollContainerRef.current;
    const seg = firstSegmentRef.current;
    if (!scroller || photos.length === 0) {
      return;
    }

    if (isMobile) {
      scrollMemoryRef.current.mobileLeft = scroller.scrollLeft;
      const segW = seg ? seg.scrollWidth : 1;
      const ratio = segW > 0 ? (scroller.scrollLeft % segW) / segW : 0;
      const idx = Math.min(photos.length - 1, Math.max(0, Math.floor(ratio * photos.length)));
      if (idx !== activeIndex) {
        setActiveIndex(idx);
        scrollMemoryRef.current.activeIndex = idx;
      }
    } else {
      scrollMemoryRef.current.desktopTop = scroller.scrollTop;
      const segH = seg ? seg.scrollHeight : 1;
      const ratio = segH > 0 ? (scroller.scrollTop % segH) / segH : 0;
      const idx = Math.min(photos.length - 1, Math.max(0, Math.floor(ratio * photos.length)));
      if (idx !== activeIndex) {
        setActiveIndex(idx);
        scrollMemoryRef.current.activeIndex = idx;
      }
    }
  }, [isMobile, photos.length, activeIndex, scrollMemoryRef]);

  const markManualInteraction = useCallback(() => {
    lastManualAtRef.current = performance.now();
  }, []);

  const handlePhotoActivate = useCallback(
    (photo: PublicGalleryPhoto, index: number) => {
      if (pointerDragRef.current?.moved) {
        return;
      }
      const scroller = scrollContainerRef.current;
      if (scroller) {
        if (isMobile) {
          scrollMemoryRef.current.mobileLeft = scroller.scrollLeft;
        } else {
          scrollMemoryRef.current.desktopTop = scroller.scrollTop;
        }
      }
      scrollMemoryRef.current.activeIndex = index;
      setActiveIndex(index);
      markManualInteraction();

      if (!photo.locationId) {
        setInspectPhoto(photo);
        return;
      }
      setRevealingId(photo.id);
      onRevealPhoto(photo);
    },
    [isMobile, onRevealPhoto, markManualInteraction, scrollMemoryRef]
  );

  if (photos.length === 0) {
    return null;
  }

  // 收起态：优雅纤细的玻璃书签入口
  if (collapsed) {
    return (
      <button
        type="button"
        className={`${isMobile ? styles.mobileCollapsedPill : styles.desktopCollapsedTab} ${
          isVisible ? styles.tabVisible : styles.tabHidden
        }`}
        aria-label="展开动态旅行画廊"
        onClick={onToggleCollapse}
        data-testid="travel-gallery-expand-btn"
      >
        <span className={styles.tabDot} aria-hidden="true" />
        <span>旅图画廊</span>
      </button>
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
    return (
      <button
        key={`${photo.id}-${keySuffix}`}
        type="button"
        className={`${styles.photoCard} ${aspectClass} ${
          isRevealing ? styles.photoCardRevealing : ''
        }`}
        aria-label={
          isLocatable
            ? `查看馆藏旅行照片 ${index + 1}，点击揭晓拍摄地`
            : `静赏馆藏旅行照片 ${index + 1}`
        }
        onPointerDown={(e) => {
          pointerDragRef.current = { x: e.clientX, y: e.clientY, moved: false };
          markManualInteraction();
        }}
        onPointerMove={(e) => {
          if (!pointerDragRef.current) return;
          if (
            Math.hypot(
              e.clientX - pointerDragRef.current.x,
              e.clientY - pointerDragRef.current.y
            ) > 8
          ) {
            pointerDragRef.current.moved = true;
          }
        }}
        onPointerUp={() => {
          const moved = pointerDragRef.current?.moved;
          if (!moved) {
            setTimeout(() => {
              pointerDragRef.current = null;
            }, 0);
          } else {
            setTimeout(() => {
              pointerDragRef.current = null;
            }, 60);
          }
        }}
        onClick={() => handlePhotoActivate(photo, index)}
        data-testid="gallery-photo-card"
        data-photo-index={index}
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
    );
  };

  const renderDesktopSegment = (suffix: string) => (
    <div
      ref={suffix === 'a' ? firstSegmentRef : undefined}
      className={styles.editorialSegment}
      aria-hidden={suffix === 'b'}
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
        aria-label="动态旅行画廊"
        aria-hidden={!isVisible}
        data-testid="travel-gallery-panel"
        onMouseEnter={() => {
          isHoveredRef.current = true;
        }}
        onMouseLeave={() => {
          isHoveredRef.current = false;
          markManualInteraction();
        }}
        onFocusCapture={() => {
          isFocusingRef.current = true;
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            isFocusingRef.current = false;
            markManualInteraction();
          }
        }}
      >
        {!isMobile ? (
          <button
            type="button"
            className={styles.edgeCollapseHandle}
            aria-label="收起动态旅行画廊"
            title="收起画廊以全屏浏览地球"
            onClick={onToggleCollapse}
          >
            <span aria-hidden="true">›</span>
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
              onClick={() => {
                setAutoPlayEnabled((prev) => !prev);
                markManualInteraction();
              }}
              data-testid="gallery-autoplay-toggle"
            >
              {autoPlayEnabled && !reducedMotion ? 'Ⅱ' : '▶'}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label="收起动态旅行画廊"
              title="收起画廊"
              onClick={onToggleCollapse}
            >
              {isMobile ? '↓' : '×'}
            </button>
          </div>
        </header>

        <div
          ref={scrollContainerRef}
          className={isMobile ? styles.mobileScroller : styles.desktopScroller}
          onScroll={handleScroll}
          onWheel={markManualInteraction}
          onTouchStart={markManualInteraction}
          onTouchMove={markManualInteraction}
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

        {!isMobile ? (
          <footer className={styles.footer}>
            <span>馆藏实拍</span>
            <span className={styles.footerDot} aria-hidden="true" />
            <span>点击任意画面揭晓拍摄地</span>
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
      ) : null}
    </>
  );
}
