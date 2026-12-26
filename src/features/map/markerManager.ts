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
/** 挂卡缩略图并发加载上限：保持框架齐出同时避免瞬间打满连接数 */
const MAX_CONCURRENT_IMAGE_LOADS = 6;

export type UnifiedMarkerRenderItem = MapMarkerRenderItem;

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

type ImageLoadStatus = 'idle' | 'loading' | 'loaded' | 'failed';

interface ManagedMarkerRecord extends ManagedMarkerSnapshot {
  contentKey: string;
  item: UnifiedMarkerRenderItem;
  marker: Marker;
  imgEl: HTMLImageElement | null;
  targetThumbUrl: string;
  imgStatus: ImageLoadStatus;
  cleanup: () => void;
}

function buildPhotoCardElements(
  item: MapMarkerRenderItem,
  isSelected: boolean,
  expandFan: boolean
): {
  root: HTMLDivElement;
  inner: HTMLDivElement;
  img: HTMLImageElement;
  targetThumbUrl: string;
} {
  const isCluster = item.kind === 'cluster';
  const isSpecial = isCluster ? item.hasSpecial : item.location.hasSpecialJournal;
  const label = isCluster ? item.label : item.location.name;
  const targetThumbUrl =
    (isCluster ? item.coverThumbUrl : item.location.resolvedThumbUrl) ||
    FALLBACK_THUMB_URL;
  const journalCount = isCluster ? 0 : item.location.publishedJournalCount;
  const hasStack = isCluster || journalCount > 1;

  // 严格 TD-03 四层 DOM 契约：Marker Root 保持裸 div（零自定义样式/类）
  const root = document.createElement('div');
  const inner = document.createElement('div');
  inner.className = 'tja-photo-marker';
  if (isCluster) {
    inner.classList.add('tja-cluster-marker');
  }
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
      ? `${label}区域合并挂卡（共 ${item.locationCount} 处地点，点击展开）`
      : `${label}地点档案（${journalCount} 篇已发布手记）`
  );
  inner.title = isCluster
    ? `${label} · ${item.locationCount} 处地点`
    : label;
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
  img.alt = label;
  img.draggable = false;
  img.decoding = 'async';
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

  const connector = document.createElement('div');
  connector.className = 'tja-polaroid-connector';
  connector.setAttribute('aria-hidden', 'true');

  const anchor = document.createElement('div');
  anchor.className =
    isCluster || isSpecial
      ? 'tja-polaroid-anchor'
      : 'tja-polaroid-anchor tja-anchor-standard';

  inner.appendChild(connector);
  inner.appendChild(frame);
  inner.appendChild(anchor);
  root.appendChild(inner);

  return { root, inner, img, targetThumbUrl };
}

function buildMinimalPinElements(
  item: UnifiedMarkerRenderItem,
  isSelected: boolean
): { root: HTMLDivElement; inner: HTMLDivElement } {
  const isCluster = item.kind === 'cluster';
  const isSpecial = isCluster
    ? item.hasSpecial
    : item.location.hasSpecialJournal;
  const labelText = isCluster
    ? `${item.label} (${item.locationCount} 处)`
    : item.location.publishedJournalCount > 1
      ? `${item.location.name} (${item.location.publishedJournalCount} 篇)`
      : item.location.name;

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

function buildItemContentKey(
  item: UnifiedMarkerRenderItem,
  showPhotos: boolean
): string {
  const mode = showPhotos ? 'photo' : 'pin';
  if (item.kind === 'cluster') {
    return `${mode}:C:${item.id}:${item.label}:${item.locationCount}:${
      item.hasSpecial ? 1 : 0
    }:${item.coverThumbUrl}`;
  }
  return `${mode}:L:${item.id}:${item.location.name}:${item.location.publishedJournalCount}:${
    item.location.hasSpecialJournal ? 1 : 0
  }:${item.location.resolvedThumbUrl}`;
}

/**
 * MapLibre Marker 管理器（正式版 118px/92px 纯白相纸合并挂卡 + 增量 DOM Diff + 视口优先渐进淡入）
 * - 严格维护 TD-03 四层 DOM 锚点契约：未改变的挂卡原地保留 DOM 与图片状态，零整屏重建闪烁
 * - 地理锚点固定在真实经纬度投影坐标，仅对卡片本体写入受限竖直局部避让（--fan-x / --fan-y，零旋转）
 */
export class MarkerManager {
  private readonly callbacks: MarkerManagerCallbacks;
  private mapRef: MapLibreMap | null = null;
  private records: ManagedMarkerRecord[] = [];
  private recordById = new Map<string, ManagedMarkerRecord>();
  private readonly loadedImageUrls = new Set<string>();
  private readonly failedImageUrls = new Set<string>();
  private inFlightImageLoads = 0;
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

  /**
   * 应用固定锚点 + 受限局部屏幕避让布局与四态正交标记：
   * - Marker Root 与地理锚点永远严格对齐真实经纬度投影坐标
   * - 仅对 .tja-polaroid-frame 施加受限局部平移 (--fan-x / --fan-y)，保持竖直不旋转
   * - 偏移量显著时显示低干扰细连接线明确锚点对应关系
   * - 绝不因卡片重叠隐藏任何正面可见地点；球面背面完全由 hemisphereDepth 控制
   */
  applyCollisionLayout(adjustments: Map<string, MarkerLayoutAdjustment>): void {
    const bottomGap = window.innerWidth <= 768 ? 12 : 16;
    for (const record of this.records) {
      const adj = adjustments.get(record.id);
      const isFarside = record.inner.classList.contains('tja-is-farside');
      const isSelected = record.inner.classList.contains('tja-is-selected');

      // 严禁旋转卡片
      if (record.inner.style.getPropertyValue('--fan-rot')) {
        record.inner.style.removeProperty('--fan-rot');
      }

      if (!adj) {
        record.inner.style.removeProperty('--fan-x');
        record.inner.style.removeProperty('--fan-y');
        record.inner.style.removeProperty('--connector-len');
        record.inner.style.removeProperty('--connector-angle');
        record.inner.classList.remove(
          'tja-has-offset',
          'tja-is-occluded',
          'tja-is-temp-hidden'
        );
        record.inner.dataset.panelOcclusion = 'clear';
        record.inner.dataset.cardCollision = 'none';
        record.inner.dataset.capacityStatus = 'normal';
        record.inner.dataset.hiddenReason = 'none';
        continue;
      }

      record.inner.dataset.panelOcclusion = adj.panelOcclusion;
      record.inner.dataset.cardCollision = adj.cardCollision;
      record.inner.dataset.capacityStatus = adj.capacityStatus;
      record.inner.dataset.hiddenReason = adj.hiddenReason;

      // 背面挂卡完全由 hemisphereDepth 控制隐藏；仅正面挂卡按 panelOcclusion / temporarilyHidden 切换态
      const isPanelCovered = !isFarside && adj.panelOcclusion === 'covered';
      const isTempHidden = !isFarside && adj.temporarilyHidden;
      record.inner.classList.toggle('tja-is-occluded', isPanelCovered);
      record.inner.classList.toggle('tja-is-temp-hidden', isTempHidden);

      if (isFarside || (adj.fanX === 0 && adj.fanY === 0)) {
        record.inner.style.removeProperty('--fan-x');
        record.inner.style.removeProperty('--fan-y');
        record.inner.style.removeProperty('--connector-len');
        record.inner.style.removeProperty('--connector-angle');
        record.inner.classList.remove('tja-has-offset');
      } else {
        record.inner.style.setProperty('--fan-x', `${adj.fanX}px`);
        record.inner.style.setProperty('--fan-y', `${adj.fanY}px`);
        const offsetDist = Math.hypot(adj.fanX, adj.fanY);
        if (offsetDist >= 14 && !isTempHidden) {
          const vx = adj.fanX;
          const vy = -bottomGap + adj.fanY;
          const len = Math.max(0, Math.round(Math.hypot(vx, vy)));
          const angleDeg = (Math.atan2(vx, -vy) * 180) / Math.PI;
          record.inner.style.setProperty('--connector-len', `${len}px`);
          record.inner.style.setProperty(
            '--connector-angle',
            `${angleDeg.toFixed(1)}deg`
          );
          record.inner.classList.add('tja-has-offset');
        } else {
          record.inner.style.removeProperty('--connector-len');
          record.inner.style.removeProperty('--connector-angle');
          record.inner.classList.remove('tja-has-offset');
        }
      }

      if (!isFarside && !isSelected) {
        const baseZ = record.inner.dataset.hemisphereVisibility === 'horizon' ? 15 : 20;
        const nextZ = String(baseZ + Math.max(0, Math.min(12, adj.layerOffset)));
        if (record.root.style.zIndex !== nextZ) {
          record.root.style.zIndex = nextZ;
        }
      }
    }

    // 布局变化后重新按视口优先级推进挂卡图片加载队列（不会改动任何挂卡坐标）
    this.flushImageLoadQueue();
  }

  /**
   * 视口优先图片渐进淡入队列：
   * - 框架与固定 6:5 占位底色先齐出，图片异步解码完成后添加 tja-img-loaded 淡入，零布局重排
   * - 优先顺序：选中/交互 > 正面且视口内（按距视口中心距离升序）> 地平线 > 视口外
   */
  private flushImageLoadQueue(): void {
    if (!this.showPhotosMode || this.records.length === 0) {
      return;
    }

    // 先同步处理所有已命中缓存或使用默认占位图的记录（零并发占用、无闪烁）
    for (const record of this.records) {
      if (record.imgStatus !== 'idle' || !record.imgEl) {
        continue;
      }
      const url = record.targetThumbUrl;
      if (url === FALLBACK_THUMB_URL || this.loadedImageUrls.has(url)) {
        this.applyImmediateImage(record, url, 'loaded');
      } else if (this.failedImageUrls.has(url)) {
        this.applyImmediateImage(record, FALLBACK_THUMB_URL, 'failed');
      }
    }

    if (this.inFlightImageLoads >= MAX_CONCURRENT_IMAGE_LOADS) {
      return;
    }

    const map = this.mapRef;
    const container = map?.getContainer();
    const width = container?.clientWidth ?? 0;
    const height = container?.clientHeight ?? 0;
    const centerX = width / 2;
    const centerY = height / 2;

    const pending: Array<{ record: ManagedMarkerRecord; score: number }> = [];
    for (const record of this.records) {
      if (record.imgStatus !== 'idle' || !record.imgEl) {
        continue;
      }
      const isFarside = record.inner.classList.contains('tja-is-farside');
      const isTempHidden = record.inner.classList.contains('tja-is-temp-hidden');
      // 背面与临时隐藏卡片暂缓占带宽，转回正面立刻进入队首
      if (isFarside || isTempHidden) {
        continue;
      }
      const isSelected = record.inner.classList.contains('tja-is-selected');
      const isInteracting = record.id === this.interactingMarkerId;
      let score = 0;

      if (isSelected || isInteracting) {
        score = -10000;
      } else if (map && width > 0 && height > 0) {
        const pt = map.project(record.lnglat);
        const inViewport =
          pt.x >= -140 && pt.x <= width + 140 && pt.y >= -140 && pt.y <= height + 140;
        const dist = Math.hypot(pt.x - centerX, pt.y - centerY);
        const isHorizon = record.inner.dataset.hemisphereVisibility === 'horizon';
        const isClusterPenalty = record.kind === 'cluster' ? -120 : 0;
        score = (inViewport ? 0 : 4000) + (isHorizon ? 800 : 0) + isClusterPenalty + dist;
      }
      pending.push({ record, score });
    }

    if (pending.length === 0) {
      return;
    }

    pending.sort((a, b) => a.score - b.score || a.record.id.localeCompare(b.record.id));

    for (const { record } of pending) {
      if (this.inFlightImageLoads >= MAX_CONCURRENT_IMAGE_LOADS) {
        break;
      }
      this.startRecordImageLoad(record);
    }
  }

  private applyImmediateImage(
    record: ManagedMarkerRecord,
    url: string,
    status: 'loaded' | 'failed'
  ): void {
    const img = record.imgEl;
    if (!img) return;
    record.imgStatus = status;
    if (img.getAttribute('src') !== url) {
      img.src = url;
    }
    img.classList.add('tja-img-loaded');
  }

  private startRecordImageLoad(record: ManagedMarkerRecord): void {
    const img = record.imgEl;
    if (!img || record.imgStatus !== 'idle') {
      return;
    }
    const url = record.targetThumbUrl;
    record.imgStatus = 'loading';
    this.inFlightImageLoads += 1;
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      img.removeEventListener('load', onLoad);
      img.removeEventListener('error', onError);
      this.inFlightImageLoads = Math.max(0, this.inFlightImageLoads - 1);

      const isStillMounted =
        this.recordById.get(record.id) === record && record.imgEl === img;
      if (ok) {
        this.loadedImageUrls.add(url);
        if (isStillMounted) {
          record.imgStatus = 'loaded';
          img.classList.add('tja-img-loaded');
        }
      } else {
        this.failedImageUrls.add(url);
        if (isStillMounted) {
          record.imgStatus = 'failed';
          if (img.getAttribute('src') !== FALLBACK_THUMB_URL) {
            img.src = FALLBACK_THUMB_URL;
          }
          // 回退占位图同样淡入展示，绝不留空或触发布局重排
          img.classList.add('tja-img-loaded');
        }
      }
      this.flushImageLoadQueue();
    };

    const onLoad = () => finish(true);
    const onError = () => finish(false);

    img.addEventListener('load', onLoad);
    img.addEventListener('error', onError);
    img.src = url;

    // 命中浏览器同步内存缓存时立即完成并释放并发槽位
    if (img.complete && img.naturalWidth > 0) {
      finish(true);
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

  private createRecord(
    map: MapLibreMap,
    item: UnifiedMarkerRenderItem,
    contentKey: string,
    showPhotos: boolean,
    expandFan: boolean
  ): ManagedMarkerRecord {
    const memberLocationIds =
      item.kind === 'cluster' ? item.memberLocationIds : [item.location.id];
    const isSelected = Boolean(
      this.selectedLocationId &&
        (item.kind === 'location'
          ? item.location.id === this.selectedLocationId
          : memberLocationIds.includes(this.selectedLocationId))
    );

    const built = showPhotos
      ? buildPhotoCardElements(item, isSelected, expandFan)
      : {
          ...buildMinimalPinElements(item, isSelected),
          img: null as HTMLImageElement | null,
          targetThumbUrl: '',
        };
    const { root, inner, img, targetThumbUrl } = built;

    const recordRef: { current: ManagedMarkerRecord | null } = { current: null };

    const handleMouseEnter = () => {
      const cur = recordRef.current;
      if (!cur) return;
      this.interactingMarkerId = cur.id;
      this.scheduleHoverPrewarm(cur.id, cur.lnglat);
    };
    const handleMouseLeave = () => {
      const cur = recordRef.current;
      if (!cur) return;
      if (this.interactingMarkerId === cur.id) {
        this.interactingMarkerId = null;
      }
      this.cancelMarkerPrewarm(cur.id);
    };
    const handleFocus = () => {
      const cur = recordRef.current;
      if (!cur) return;
      this.interactingMarkerId = cur.id;
      this.scheduleHoverPrewarm(cur.id, cur.lnglat);
    };
    const handleBlur = () => {
      const cur = recordRef.current;
      if (!cur) return;
      if (this.interactingMarkerId === cur.id) {
        this.interactingMarkerId = null;
      }
      this.cancelMarkerPrewarm(cur.id);
    };
    const handlePointerDown = () => {
      const cur = recordRef.current;
      if (!cur) return;
      this.interactingMarkerId = cur.id;
      this.triggerPrewarmNow(cur.id, cur.lnglat);
    };
    const activateMarker = (event: Event) => {
      event.stopPropagation();
      const cur = recordRef.current;
      if (!cur) return;
      this.triggerPrewarmNow(cur.id, cur.lnglat);
      const latestItem = cur.item;
      if (latestItem.kind === 'cluster') {
        this.callbacks.onClusterClick(latestItem);
      } else {
        this.callbacks.onLocationClick(latestItem.location);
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
      anchor: showPhotos ? 'bottom' : 'center',
      offset: showPhotos ? [0, 4] : [0, 0],
      opacityWhenCovered: '1',
      subpixelPositioning: true,
    })
      .setLngLat(item.lnglat)
      .addTo(map);

    const record: ManagedMarkerRecord = {
      id: item.id,
      kind: item.kind,
      contentKey,
      item,
      memberLocationIds,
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
      imgEl: img,
      targetThumbUrl,
      imgStatus: 'idle',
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
    };
    recordRef.current = record;
    return record;
  }

  /**
   * 增量同步地图挂卡集合：
   * - 未变化的 Marker 原地复用 DOM 与图片状态
   * - 仅移除失效项、仅创建新增项，杜绝整屏闪烁与无谓重排
   */
  sync(
    map: MapLibreMap,
    locations: readonly LocationMapCard[],
    options: {
      zoom: number;
      showPhotos: boolean;
      selectedLocationId: string | null;
      renderItems?: readonly UnifiedMarkerRenderItem[];
      compact?: boolean;
      maxZoom?: number;
      adaptiveQuota?: number;
      force?: boolean;
    }
  ): boolean {
    this.mapRef = map;
    const items: readonly UnifiedMarkerRenderItem[] =
      options.renderItems ??
      computeMapMarkerItems(locations, options.zoom, {
        compact: options.compact,
        maxZoom: options.maxZoom,
        adaptiveQuota: options.adaptiveQuota,
      });

    const expandFan = options.zoom >= 4.0;
    this.showPhotosMode = options.showPhotos;
    this.selectedLocationId = options.selectedLocationId;

    if (options.force) {
      this.clear();
    }

    const nextIds = new Set<string>();
    const nextRecords: ManagedMarkerRecord[] = [];
    let domChanged = false;

    for (const item of items) {
      if (nextIds.has(item.id)) {
        continue;
      }
      nextIds.add(item.id);

      const contentKey = buildItemContentKey(item, options.showPhotos);
      const existing = this.recordById.get(item.id);

      if (existing && existing.contentKey === contentKey) {
        existing.item = item;
        if (
          Math.abs(existing.lnglat[0] - item.lnglat[0]) > 1e-6 ||
          Math.abs(existing.lnglat[1] - item.lnglat[1]) > 1e-6
        ) {
          existing.lnglat = item.lnglat;
          existing.marker.setLngLat(item.lnglat);
          domChanged = true;
        }
        if (options.showPhotos) {
          const hasStack =
            item.kind === 'cluster' ||
            item.location.publishedJournalCount > 1;
          existing.inner.classList.toggle(
            'tja-is-fan-expanded',
            expandFan && hasStack
          );
        }
        nextRecords.push(existing);
      } else {
        if (existing) {
          if (this.interactingMarkerId === existing.id) {
            this.interactingMarkerId = null;
          }
          existing.cleanup();
          existing.marker.remove();
          this.recordById.delete(existing.id);
        }
        const created = this.createRecord(
          map,
          item,
          contentKey,
          options.showPhotos,
          expandFan
        );
        this.recordById.set(created.id, created);
        nextRecords.push(created);
        domChanged = true;
      }
    }

    for (const [oldId, oldRec] of this.recordById.entries()) {
      if (!nextIds.has(oldId)) {
        if (this.interactingMarkerId === oldId) {
          this.interactingMarkerId = null;
        }
        this.cancelMarkerPrewarm(oldId);
        oldRec.cleanup();
        oldRec.marker.remove();
        this.recordById.delete(oldId);
        domChanged = true;
      }
    }

    this.records = nextRecords;
    this.syncSelection(options.selectedLocationId);
    this.flushImageLoadQueue();
    return domChanged;
  }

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
    this.recordById.clear();
  }

  destroy(): void {
    this.clear();
    this.mapRef = null;
  }
}
