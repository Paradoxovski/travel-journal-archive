import { Marker, type Map as MapLibreMap } from 'maplibre-gl';
import type { LocationMapCard } from '../../types/domain';
import {
  computeMapMarkerItems,
  type ClusterMarkerItem,
  type MapMarkerRenderItem,
} from './clusterEngine';
import type { DepthTrackedMarkerItem } from './hemisphereDepth';
import type { MarkerLayoutAdjustment } from './markerCollision';
import './markers.css';

/** 悬停防抖时长（毫秒）：过滤鼠标快速划过产生的无谓预热请求 */
export const HOVER_PREWARM_DELAY_MS = 120;
const FALLBACK_THUMB_URL = '/fallback-cover.svg';

export interface MarkerManagerCallbacks {
  onLocationClick: (location: LocationMapCard) => void;
  onClusterClick: (cluster: ClusterMarkerItem) => void;
  onPrewarmRequest: (lng: number, lat: number) => void;
  onPrewarmCancel: () => void;
}

export interface ManagedMarkerSnapshot extends DepthTrackedMarkerItem {
  id: string;
  kind: 'location' | 'cluster';
  memberLocationIds: readonly string[];
  hasSpecial: boolean;
  publishedJournalCount: number;
}

interface ManagedMarkerRecord extends ManagedMarkerSnapshot {
  marker: Marker;
  cleanup: () => void;
}

function buildPhotoCardElements(
  item: MapMarkerRenderItem,
  isSelected: boolean,
  expandFan: boolean
): { root: HTMLDivElement; inner: HTMLDivElement } {
  const isCluster = item.kind === 'cluster';
  const isSpecial = isCluster ? item.hasSpecial : item.location.hasSpecialJournal;
  const label = isCluster ? item.label : item.location.name;
  const thumbUrl = isCluster
    ? item.coverThumbUrl
    : item.location.resolvedThumbUrl;
  const journalCount = isCluster ? 0 : item.location.publishedJournalCount;
  const hasStack = isCluster || journalCount > 1;

  // 严格 TD-03 四层 DOM 契约：Marker Root 保持裸 div（零自定义样式/类）
  const root = document.createElement('div');
  const inner = document.createElement('div');
  inner.className = 'tja-photo-marker';
  if (isSpecial) {
    inner.classList.add('tja-is-special');
  }
  if (isSelected) {
    inner.classList.add('tja-is-selected');
  }
  if (expandFan && hasStack) {
    inner.classList.add('tja-is-fan-expanded');
  }
  inner.setAttribute('role', 'button');
  inner.setAttribute('tabindex', '0');
  inner.setAttribute(
    'aria-label',
    isCluster
      ? `${label}聚合地点（${item.locationCount} 处）`
      : `${label}地点档案（${journalCount} 篇已发布手记）`
  );
  inner.title = label;
  inner.dataset.markerKind = item.kind;
  inner.dataset.markerId = item.id;

  const frame = document.createElement('div');
  frame.className = hasStack
    ? 'tja-polaroid-frame tja-polaroid-stack'
    : 'tja-polaroid-frame';

  const photoWrap = document.createElement('div');
  photoWrap.className = 'tja-polaroid-photo-wrap';

  const img = document.createElement('img');
  img.className = 'tja-polaroid-img';
  img.src = thumbUrl || FALLBACK_THUMB_URL;
  img.alt = label;
  img.draggable = false;
  img.decoding = 'async';
  img.addEventListener('error', () => {
    if (!img.src.endsWith(FALLBACK_THUMB_URL)) {
      img.src = FALLBACK_THUMB_URL;
    }
  });
  photoWrap.appendChild(img);

  if (isSpecial) {
    const topBadge = document.createElement('span');
    topBadge.className = 'tja-polaroid-top-badge';
    const badgeDot = document.createElement('span');
    badgeDot.className = 'tja-polaroid-top-badge-dot';
    const badgeText = document.createElement('span');
    badgeText.textContent = '特殊记忆';
    topBadge.appendChild(badgeDot);
    topBadge.appendChild(badgeText);
    photoWrap.appendChild(topBadge);
  }
  frame.appendChild(photoWrap);

  const meta = document.createElement('div');
  meta.className = 'tja-polaroid-meta';

  const cityEl = document.createElement('span');
  cityEl.className = 'tja-polaroid-city';
  cityEl.textContent = label;

  const countEl = document.createElement('span');
  countEl.className = 'tja-polaroid-count';
  countEl.textContent = isCluster
    ? `${item.locationCount} 处`
    : `${journalCount} 篇`;

  meta.appendChild(cityEl);
  meta.appendChild(countEl);
  frame.appendChild(meta);

  const stem = document.createElement('div');
  stem.className = 'tja-polaroid-stem';
  stem.setAttribute('aria-hidden', 'true');

  const anchor = document.createElement('div');
  anchor.className =
    isCluster || isSpecial
      ? 'tja-polaroid-anchor'
      : 'tja-polaroid-anchor tja-anchor-standard';

  inner.appendChild(frame);
  inner.appendChild(stem);
  inner.appendChild(anchor);
  root.appendChild(inner);

  return { root, inner };
}

function buildMinimalPinElements(
  item: MapMarkerRenderItem,
  isSelected: boolean
): { root: HTMLDivElement; inner: HTMLDivElement } {
  const isCluster = item.kind === 'cluster';
  const isSpecial = isCluster ? item.hasSpecial : item.location.hasSpecialJournal;
  const labelText = isCluster
    ? `${item.label} (${item.locationCount} 处)`
    : item.location.publishedJournalCount > 1
      ? `${item.location.name} (${item.location.publishedJournalCount} 篇)`
      : item.location.name;

  // 严格 TD-03 四层 DOM 契约：Marker Root 保持裸 div
  const root = document.createElement('div');
  const inner = document.createElement('div');
  inner.className = 'tja-minimal-pin';
  inner.setAttribute('role', 'button');
  inner.setAttribute('tabindex', '0');
  inner.setAttribute('aria-label', labelText);
  inner.dataset.markerKind = item.kind;
  inner.dataset.markerId = item.id;

  const dot = document.createElement('div');
  dot.className = 'tja-pin-dot';
  if (isSpecial) {
    dot.classList.add('tja-is-special');
    dot.textContent = '★';
  }
  if (isSelected) {
    dot.classList.add('tja-is-selected');
  }

  const label = document.createElement('div');
  label.className = 'tja-pin-label';
  label.textContent = labelText;

  inner.appendChild(dot);
  inner.appendChild(label);
  root.appendChild(inner);

  return { root, inner };
}

function buildRenderSignature(
  items: readonly MapMarkerRenderItem[],
  showPhotos: boolean
): string {
  const itemPart = items
    .map((item) =>
      item.kind === 'cluster'
        ? `C:${item.id}:${item.label}:${item.locationCount}:${item.hasSpecial ? 1 : 0}`
        : `L:${item.id}:${item.location.publishedJournalCount}:${
            item.location.hasSpecialJournal ? 1 : 0
          }:${item.location.resolvedThumbUrl}`
    )
    .join(',');
  return `${showPhotos ? 'photo' : 'pin'}|${itemPart}`;
}

/**
 * MapLibre Marker 管理器
 * - 严格维护四层 DOM 锚点契约、按签名复用与完整销毁清理
 * - 将悬停（120ms 防抖）/ 按压 / 聚焦 / 点击统一桥接至 Task 0.2 预热与取消通道
 */
export class MarkerManager {
  private readonly callbacks: MarkerManagerCallbacks;
  private records: ManagedMarkerRecord[] = [];
  private lastSignature = '';
  private showPhotosMode = true;
  private selectedLocationId: string | null = null;
  private interactingMarkerId: string | null = null;
  private hoverTimerId: ReturnType<typeof setTimeout> | null = null;
  private pendingPrewarmMarkerId: string | null = null;
  private activePrewarmMarkerId: string | null = null;
  private revealPulseTimerId: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: MarkerManagerCallbacks) {
    this.callbacks = callbacks;
  }

  getTrackedItems(): readonly ManagedMarkerSnapshot[] {
    return this.records;
  }

  getInteractingMarkerId(): string | null {
    return this.interactingMarkerId;
  }

  /** 应用受限局部避让、细连接线几何参数与面板遮挡状态（绝不修改裸 root 位置或 transform） */
  applyCollisionLayout(adjustments: Map<string, MarkerLayoutAdjustment>): void {
    const baseAnchorGapPx = 15;
    for (const record of this.records) {
      const adj = adjustments.get(record.id);
      const isFarside = record.inner.classList.contains('tja-is-farside');
      const isSelected = record.inner.classList.contains('tja-is-selected');
      if (!adj || isFarside) {
        record.inner.classList.remove(
          'tja-is-occluded',
          'tja-is-dodged',
          'tja-has-offset'
        );
        record.inner.style.removeProperty('--tja-offset-x');
        record.inner.style.removeProperty('--tja-offset-y');
        record.inner.style.removeProperty('--tja-stem-len');
        record.inner.style.removeProperty('--tja-stem-angle');
        continue;
      }

      const offsetDist = Math.hypot(adj.fanX, adj.fanY);
      const hasOffset = this.showPhotosMode && offsetDist >= 4;

      record.inner.classList.toggle('tja-is-occluded', adj.occluded);
      record.inner.classList.toggle('tja-is-dodged', adj.occlusionState === 'dodged');
      record.inner.classList.toggle('tja-has-offset', hasOffset);

      if (hasOffset) {
        const dx = adj.fanX;
        const dy = adj.fanY - baseAnchorGapPx;
        const stemLen = Math.max(0, Math.round(Math.hypot(dx, dy)));
        const stemAngle = Number(((Math.atan2(dx, -dy) * 180) / Math.PI).toFixed(1));
        record.inner.style.setProperty('--tja-offset-x', `${adj.fanX}px`);
        record.inner.style.setProperty('--tja-offset-y', `${adj.fanY}px`);
        record.inner.style.setProperty('--tja-stem-len', `${stemLen}px`);
        record.inner.style.setProperty('--tja-stem-angle', `${stemAngle}deg`);
      } else {
        record.inner.style.removeProperty('--tja-offset-x');
        record.inner.style.removeProperty('--tja-offset-y');
        record.inner.style.removeProperty('--tja-stem-len');
        record.inner.style.removeProperty('--tja-stem-angle');
      }

      // 仅对正面非选中挂卡施加温和层级偏移（20–32），不干扰选中（40）与悬停（80）层级
      if (!isSelected) {
        const baseZ = record.root.style.zIndex === '15' ? 15 : 20;
        const nextZ = String(baseZ + Math.max(0, Math.min(12, adj.layerOffset)));
        if (record.root.style.zIndex !== nextZ) {
          record.root.style.zIndex = nextZ;
        }
      }
    }
  }

  private clearHoverTimer(): void {
    if (this.hoverTimerId !== null) {
      clearTimeout(this.hoverTimerId);
      this.hoverTimerId = null;
    }
    this.pendingPrewarmMarkerId = null;
  }

  private triggerPrewarmNow(markerId: string, lnglat: [number, number]): void {
    this.clearHoverTimer();
    this.activePrewarmMarkerId = markerId;
    this.callbacks.onPrewarmRequest(lnglat[0], lnglat[1]);
  }

  private scheduleHoverPrewarm(markerId: string, lnglat: [number, number]): void {
    this.clearHoverTimer();
    this.pendingPrewarmMarkerId = markerId;
    this.hoverTimerId = setTimeout(() => {
      this.hoverTimerId = null;
      this.pendingPrewarmMarkerId = null;
      this.activePrewarmMarkerId = markerId;
      this.callbacks.onPrewarmRequest(lnglat[0], lnglat[1]);
    }, HOVER_PREWARM_DELAY_MS);
  }

  private cancelMarkerPrewarm(markerId: string): void {
    if (this.pendingPrewarmMarkerId === markerId) {
      this.clearHoverTimer();
    }
    if (this.activePrewarmMarkerId === markerId) {
      this.activePrewarmMarkerId = null;
      this.callbacks.onPrewarmCancel();
    }
  }

  /** 为刚通过画廊揭晓的地点挂卡施加一次克制优雅的涟漪高光强调 */
  pulseReveal(locationId: string): void {
    if (this.revealPulseTimerId !== null) {
      clearTimeout(this.revealPulseTimerId);
      this.revealPulseTimerId = null;
    }
    for (const record of this.records) {
      record.inner.classList.remove('tja-is-revealed');
      if (
        record.locationId === locationId ||
        record.memberLocationIds.includes(locationId)
      ) {
        // 触发重排以支持连续揭晓同一地点时重新播放光环涟漪
        void record.inner.offsetWidth;
        record.inner.classList.add('tja-is-revealed');
      }
    }
    this.revealPulseTimerId = setTimeout(() => {
      this.revealPulseTimerId = null;
      for (const record of this.records) {
        record.inner.classList.remove('tja-is-revealed');
      }
    }, 1500);
  }

  /** 原地同步当前选中状态类名，避免无意义的 DOM 重建 */
  syncSelection(selectedLocationId: string | null): void {
    this.selectedLocationId = selectedLocationId;
    for (const record of this.records) {
      const isSelected = Boolean(
        selectedLocationId &&
          (record.locationId === selectedLocationId ||
            record.memberLocationIds.includes(selectedLocationId))
      );
      if (this.showPhotosMode) {
        record.inner.classList.toggle('tja-is-selected', isSelected);
      } else {
        const dot = record.inner.querySelector('.tja-pin-dot');
        dot?.classList.toggle('tja-is-selected', isSelected);
      }
    }
  }

  /** 按当前地点集合、缩放级别与显示模式渲染或复用 Marker */
  sync(
    map: MapLibreMap,
    locations: readonly LocationMapCard[],
    options: {
      zoom: number;
      showPhotos: boolean;
      selectedLocationId: string | null;
      compact?: boolean;
      maxZoom?: number;
      adaptiveQuota?: number;
      force?: boolean;
    }
  ): boolean {
    const items = computeMapMarkerItems(locations, options.zoom, {
      compact: options.compact,
      maxZoom: options.maxZoom,
      adaptiveQuota: options.adaptiveQuota,
    });
    const expandFan = options.zoom >= 4.0;
    const signature = `${buildRenderSignature(items, options.showPhotos)}|fan:${expandFan ? 1 : 0}`;

    this.showPhotosMode = options.showPhotos;
    this.selectedLocationId = options.selectedLocationId;

    if (!options.force && signature === this.lastSignature) {
      this.syncSelection(options.selectedLocationId);
      return false;
    }

    this.clear();
    this.lastSignature = signature;

    for (const item of items) {
      const isSelected = Boolean(
        this.selectedLocationId &&
          (item.kind === 'location'
            ? item.location.id === this.selectedLocationId
            : item.memberLocationIds.includes(this.selectedLocationId))
      );
      const { root, inner } = options.showPhotos
        ? buildPhotoCardElements(item, isSelected, expandFan)
        : buildMinimalPinElements(item, isSelected);

      const handleMouseEnter = () => {
        this.interactingMarkerId = item.id;
        this.scheduleHoverPrewarm(item.id, item.lnglat);
      };
      const handleMouseLeave = () => {
        if (this.interactingMarkerId === item.id) {
          this.interactingMarkerId = null;
        }
        this.cancelMarkerPrewarm(item.id);
      };
      const handleFocus = () => {
        this.interactingMarkerId = item.id;
        this.scheduleHoverPrewarm(item.id, item.lnglat);
      };
      const handleBlur = () => {
        if (this.interactingMarkerId === item.id) {
          this.interactingMarkerId = null;
        }
        this.cancelMarkerPrewarm(item.id);
      };
      const handlePointerDown = () => {
        this.interactingMarkerId = item.id;
        this.triggerPrewarmNow(item.id, item.lnglat);
      };
      const activateMarker = (event: Event) => {
        event.stopPropagation();
        this.triggerPrewarmNow(item.id, item.lnglat);
        if (item.kind === 'cluster') {
          this.callbacks.onClusterClick(item);
        } else {
          this.callbacks.onLocationClick(item.location);
        }
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activateMarker(event);
        }
      };

      inner.addEventListener('mouseenter', handleMouseEnter, { passive: true });
      inner.addEventListener('mouseleave', handleMouseLeave, { passive: true });
      inner.addEventListener('focus', handleFocus, { passive: true });
      inner.addEventListener('blur', handleBlur, { passive: true });
      inner.addEventListener('pointerdown', handlePointerDown, { passive: true });
      inner.addEventListener('click', activateMarker);
      inner.addEventListener('keydown', handleKeyDown);

      const marker = new Marker({
        element: root,
        anchor: options.showPhotos ? 'bottom' : 'center',
        offset: options.showPhotos ? [0, 4] : [0, 0],
        opacityWhenCovered: '1',
        // 开启亚像素定位，彻底消除 3D 地球慢速自转时的 1px 阶梯抖动
        subpixelPositioning: true,
      })
        .setLngLat(item.lnglat)
        .addTo(map);

      this.records.push({
        id: item.id,
        kind: item.kind,
        memberLocationIds:
          item.kind === 'cluster' ? item.memberLocationIds : [item.location.id],
        hasSpecial:
          item.kind === 'cluster'
            ? item.hasSpecial
            : item.location.hasSpecialJournal,
        publishedJournalCount:
          item.kind === 'cluster'
            ? item.locationCount
            : item.location.publishedJournalCount,
        marker,
        root,
        inner,
        lnglat: item.lnglat,
        locationId: item.kind === 'location' ? item.location.id : null,
        cleanup: () => {
          inner.removeEventListener('mouseenter', handleMouseEnter);
          inner.removeEventListener('mouseleave', handleMouseLeave);
          inner.removeEventListener('focus', handleFocus);
          inner.removeEventListener('blur', handleBlur);
          inner.removeEventListener('pointerdown', handlePointerDown);
          inner.removeEventListener('click', activateMarker);
          inner.removeEventListener('keydown', handleKeyDown);
        },
      });
    }

    return true;
  }

  /** 清空全部已挂载 Marker 并清理悬停防抖与活跃预热 */
  clear(): void {
    this.interactingMarkerId = null;
    this.clearHoverTimer();
    if (this.revealPulseTimerId !== null) {
      clearTimeout(this.revealPulseTimerId);
      this.revealPulseTimerId = null;
    }
    if (this.activePrewarmMarkerId !== null) {
      this.activePrewarmMarkerId = null;
      this.callbacks.onPrewarmCancel();
    }

    for (const record of this.records) {
      record.cleanup();
      record.marker.remove();
    }
    this.records = [];
    this.lastSignature = '';
  }

  destroy(): void {
    this.clear();
  }
}
