import type { ScreenObstacleRect } from '../../types/map';
import { CLUSTER_EXPAND_ZOOM } from './clusterEngine';

export interface ProjectedMarkerCandidate {
  id: string;
  kind: 'location' | 'cluster';
  x: number;
  y: number;
  isFarside: boolean;
  /** 球面余弦点积（Globe 下由 hemisphereDepth 提供；Mercator 下恒为 1） */
  sphericalDot: number;
  isSelected: boolean;
  /** 用户当前正在悬停、聚焦或按压的地点，防止操作瞬间被降级为圆点 */
  isInteracting?: boolean;
  hasSpecial?: boolean;
  publishedJournalCount?: number;
  /** 球面景深缩放（近大远小 1–0.6）；缺省 1，用于计算当前视觉占位盒。 */
  scale?: number;
}

export interface MarkerLayoutAdjustment {
  fanX: number;
  fanY: number;
  fanRot: number;
  occluded: boolean;
  /** 近景模式下未入选照片卡名额的地点降级为固定小圆点 */
  showAsDot: boolean;
  /** 经地平线迟滞判定后本轮是否视为正面候选（供下一轮迟滞复用） */
  isFrontCandidate: boolean;
}

interface MarkerCardDimensions {
  width: number;
  height: number;
  bottomGap: number;
}

/** 与 markers.css 桌面 / 移动端卡片本体尺寸保持一致 */
const STANDARD_CARD_DIMS: MarkerCardDimensions = {
  width: 118,
  height: 128,
  bottomGap: 16,
};

const COMPACT_CARD_DIMS: MarkerCardDimensions = {
  width: 92,
  height: 100,
  bottomGap: 12,
};

/**
 * 地平线显示迟滞阈值：
 * - 首次进入正面照片卡候选需 clearly front (dot >= 0.08)
 * - 已处于正面状态的地点需转过地平线边缘 (dot < -0.02) 才退出，防止边界反复显隐闪烁
 */
const FRONT_ENTER_DOT = 0.08;
const FRONT_EXIT_DOT = -0.02;

/** 视口边缘迟滞带宽（像素）：已显示的照片卡在视口边界小幅抖动时不立刻退场 */
const VIEWPORT_EXIT_HYSTERESIS_PX = 28;

/** 卡片单槽位相对本体宽高的呼吸倍率（确保照片卡稀疏克制、互不拥挤） */
const CARD_SLOT_WIDTH_MULTIPLIER = 3.2;
const CARD_SLOT_HEIGHT_MULTIPLIER = 3.0;
const MAX_ADAPTIVE_PHOTO_CARDS = 14;

/** 若锚定卡片与活动面板重叠面积超过自身 35%，则不作为新晋照片卡候选 */
const OBSTACLE_BLOCK_OVERLAP_RATIO = 0.35;

/**
 * 照片卡之间明显重叠的判定阈值（以两张相纸实际锚定屏幕矩形的交集面积占较小卡面积的比例为准）：
 * - 新晋候选卡片与已入选卡片重叠超过 6% 时降级为固定小圆点
 * - 上一轮已显示为照片卡的候选保留迟滞带宽（重叠超过 14% 才降级），避免边界微移导致每帧闪烁
 */
const CARD_OVERLAP_ENTER_MAX_RATIO = 0.06;
const CARD_OVERLAP_EXIT_MAX_RATIO = 0.14;

/** 中心距离平局容差（像素） */
const CENTER_DISTANCE_TIE_EPSILON_PX = 0.5;

function rectsIntersect(a: ScreenObstacleRect, b: ScreenObstacleRect): boolean {
  return !(
    a.right < b.left ||
    a.left > b.right ||
    a.bottom < b.top ||
    a.top > b.bottom
  );
}

function intersectionArea(a: ScreenObstacleRect, b: ScreenObstacleRect): number {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

function rectArea(rect: ScreenObstacleRect): number {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  return width > 0 && height > 0 ? width * height : 0;
}

/** 判断两张锚定相纸屏幕矩形是否超过指定面积重叠比例 */
function cardsExceedOverlapRatio(
  a: ScreenObstacleRect,
  b: ScreenObstacleRect,
  maxRatio: number
): boolean {
  const overlap = intersectionArea(a, b);
  if (overlap <= 0) {
    return false;
  }
  const minArea = Math.min(rectArea(a), rectArea(b));
  if (minArea <= 0) {
    return false;
  }
  return overlap / minArea > maxRatio;
}

function protectedPriorityRank(candidate: ProjectedMarkerCandidate): number {
  if (candidate.isSelected) return 0;
  if (candidate.isInteracting) return 1;
  return 2;
}

function compareCandidateTieBreakers(
  a: { candidate: ProjectedMarkerCandidate; distToCenter: number },
  b: { candidate: ProjectedMarkerCandidate; distToCenter: number }
): number {
  const delta = a.distToCenter - b.distToCenter;
  if (Math.abs(delta) > CENTER_DISTANCE_TIE_EPSILON_PX) {
    return delta;
  }
  const aSpecial = Boolean(a.candidate.hasSpecial);
  const bSpecial = Boolean(b.candidate.hasSpecial);
  if (aSpecial !== bSpecial) {
    return aSpecial ? -1 : 1;
  }
  const aCount = a.candidate.publishedJournalCount ?? 0;
  const bCount = b.candidate.publishedJournalCount ?? 0;
  if (aCount !== bCount) {
    return bCount - aCount;
  }
  return a.candidate.id.localeCompare(b.candidate.id);
}

function pointInsideRect(x: number, y: number, rect: ScreenObstacleRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** 精确计算若干遮挡矩形在视口矩形内的并集面积（避免重复扣减重叠面板） */
function computeClippedUnionArea(
  rects: readonly ScreenObstacleRect[],
  bounds: ScreenObstacleRect
): number {
  const clipped: ScreenObstacleRect[] = [];
  for (const r of rects) {
    const left = Math.max(bounds.left, r.left);
    const right = Math.min(bounds.right, r.right);
    const top = Math.max(bounds.top, r.top);
    const bottom = Math.min(bounds.bottom, r.bottom);
    if (right > left && bottom > top) {
      clipped.push({ left, top, right, bottom });
    }
  }
  if (clipped.length === 0) {
    return 0;
  }

  const xs = Array.from(
    new Set(clipped.flatMap((r) => [r.left, r.right]))
  ).sort((a, b) => a - b);

  let area = 0;
  for (let i = 0; i < xs.length - 1; i += 1) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const dx = x1 - x0;
    if (dx <= 0) continue;

    const yIntervals: Array<[number, number]> = [];
    for (const r of clipped) {
      if (r.left <= x0 && r.right >= x1) {
        yIntervals.push([r.top, r.bottom]);
      }
    }
    if (yIntervals.length === 0) continue;

    yIntervals.sort((a, b) => a[0] - b[0]);
    let curStart = yIntervals[0][0];
    let curEnd = yIntervals[0][1];
    let coveredY = 0;
    for (let j = 1; j < yIntervals.length; j += 1) {
      const [s, e] = yIntervals[j];
      if (s <= curEnd) {
        if (e > curEnd) curEnd = e;
      } else {
        coveredY += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    coveredY += curEnd - curStart;
    area += dx * coveredY;
  }

  return area;
}

/** 根据地图可用显示区域与卡片实际尺寸自适应计算近景照片卡上限 */
export function computeAdaptivePhotoCardLimit(
  viewportWidth: number,
  viewportHeight: number,
  obstacles: readonly ScreenObstacleRect[],
  viewportOffset: { left: number; top: number },
  compact: boolean
): number {
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return 0;
  }
  const dims = compact ? COMPACT_CARD_DIMS : STANDARD_CARD_DIMS;
  const vpRect: ScreenObstacleRect = {
    left: viewportOffset.left,
    top: viewportOffset.top,
    right: viewportOffset.left + viewportWidth,
    bottom: viewportOffset.top + viewportHeight,
  };
  const totalArea = viewportWidth * viewportHeight;
  const obstacleArea = computeClippedUnionArea(obstacles, vpRect);
  const usableArea = Math.max(0, totalArea - obstacleArea);
  const cardArea = dims.width * dims.height;
  if (usableArea < cardArea) {
    return 0;
  }
  const slotArea =
    dims.width *
    CARD_SLOT_WIDTH_MULTIPLIER *
    (dims.height * CARD_SLOT_HEIGHT_MULTIPLIER);
  const rawCount = Math.floor(usableArea / slotArea);
  return Math.max(1, Math.min(MAX_ADAPTIVE_PHOTO_CARDS, rawCount));
}

function anchoredCardBox(
  candidate: ProjectedMarkerCandidate,
  viewportOffset: { left: number; top: number },
  dims: MarkerCardDimensions
): ScreenObstacleRect {
  const safeScale =
    typeof candidate.scale === 'number' && Number.isFinite(candidate.scale)
      ? Math.max(0.1, Math.min(1, candidate.scale))
      : 1;
  const halfW = (dims.width * safeScale) / 2;
  const h = dims.height * safeScale;
  const centerX = viewportOffset.left + candidate.x;
  const bottomY = viewportOffset.top + candidate.y - dims.bottomGap;
  return {
    left: centerX - halfW,
    right: centerX + halfW,
    top: bottomY - h,
    bottom: bottomY,
  };
}

function isInsideViewportForPhotoCard(
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  dims: MarkerCardDimensions,
  wasPhotoCard: boolean
): boolean {
  const halfW = dims.width * 0.35;
  const topNeed = dims.height * 0.45;
  const pad = wasPhotoCard ? VIEWPORT_EXIT_HYSTERESIS_PX : 0;
  return (
    x >= halfW - pad &&
    x <= viewportWidth - halfW + pad &&
    y >= topNeed - pad &&
    y <= viewportHeight - 10 + pad
  );
}

/**
 * 锚定式挂卡筛选与遮挡布局：
 * - 不再对照片卡施加非零扇形平移或旋转（fanX/fanY/fanRot 恒为 0），始终锚定在真实经纬度投影点上方
 * - 远景聚合阶段（zoom < CLUSTER_EXPAND_ZOOM）保留全部聚合卡与孤立地点卡
 * - 近景展开阶段（zoom >= CLUSTER_EXPAND_ZOOM 且开启照片卡）按可用屏幕面积自适应限额：
 *   仅在地球正面且视口内、未被主要面板遮挡的地点中按距画面中心由近到远选取照片卡，
 *   始终保留已选中或正在交互的地点卡，其余正面近景地点显示固定小圆点
 */
export function computeMarkerCollisionLayout(
  candidates: readonly ProjectedMarkerCandidate[],
  obstacles: readonly ScreenObstacleRect[],
  options: {
    zoom: number;
    showPhotos: boolean;
    isGlobe?: boolean;
    viewportOffset?: { left: number; top: number };
    viewportWidth?: number;
    viewportHeight?: number;
    /** 手机窄屏：使用 92x100 紧凑相纸卡尺寸，与 markers.css 同步 */
    compact?: boolean;
    /** 上一轮被判定为正面的 Marker ID，用于地平线迟滞 */
    previouslyFrontIds?: ReadonlySet<string>;
    /** 上一轮显示为照片卡的 Marker ID，用于视口边缘迟滞 */
    previouslyPhotoCardIds?: ReadonlySet<string>;
  }
): Map<string, MarkerLayoutAdjustment> {
  const result = new Map<string, MarkerLayoutAdjustment>();
  const offsetLeft = options.viewportOffset?.left ?? 0;
  const offsetTop = options.viewportOffset?.top ?? 0;
  const viewportOffset = { left: offsetLeft, top: offsetTop };
  const viewportWidth = options.viewportWidth ?? 0;
  const viewportHeight = options.viewportHeight ?? 0;
  const isGlobe = options.isGlobe ?? true;
  const compact = Boolean(options.compact);
  const dims = compact ? COMPACT_CARD_DIMS : STANDARD_CARD_DIMS;
  const prevFront = options.previouslyFrontIds;
  const prevPhoto = options.previouslyPhotoCardIds;

  // 极简点模式：仅计算面板遮挡，不做照片卡筛选
  if (!options.showPhotos) {
    for (const cur of candidates) {
      const screenX = offsetLeft + cur.x;
      const screenY = offsetTop + cur.y;
      const pinBox: ScreenObstacleRect = {
        left: screenX - 18,
        right: screenX + 54,
        top: screenY - 14,
        bottom: screenY + 14,
      };
      const occluded =
        !cur.isSelected &&
        obstacles.some((obs) => rectsIntersect(pinBox, obs));
      result.set(cur.id, {
        fanX: 0,
        fanY: 0,
        fanRot: 0,
        occluded,
        showAsDot: false,
        isFrontCandidate: !isGlobe || !cur.isFarside,
      });
    }
    return result;
  }

  const isNearZoom = options.zoom >= CLUSTER_EXPAND_ZOOM;

  // 远景阶段：保留原有聚合卡与地点卡，不拆成圆点，也不再做扇形避让位移
  if (!isNearZoom) {
    for (const cur of candidates) {
      const box = anchoredCardBox(cur, viewportOffset, dims);
      const occluded =
        !cur.isSelected && obstacles.some((obs) => rectsIntersect(box, obs));
      const isFront = !isGlobe || !cur.isFarside;
      result.set(cur.id, {
        fanX: 0,
        fanY: 0,
        fanRot: 0,
        occluded,
        showAsDot: false,
        isFrontCandidate: isFront,
      });
    }
    return result;
  }

  // 近景阶段：根据屏幕可用区域自适应计算照片卡名额，优先展示画面中心附近的正面地点
  const quota = computeAdaptivePhotoCardLimit(
    viewportWidth,
    viewportHeight,
    obstacles,
    viewportOffset,
    compact
  );
  const centerX = viewportWidth / 2;
  const centerY = viewportHeight / 2;

  const frontStatusById = new Map<string, boolean>();
  const cardBoxById = new Map<string, ScreenObstacleRect>();
  const protectedEntries: Array<{
    candidate: ProjectedMarkerCandidate;
    distToCenter: number;
    isFront: boolean;
    box: ScreenObstacleRect;
  }> = [];
  const eligible: Array<{
    candidate: ProjectedMarkerCandidate;
    distToCenter: number;
  }> = [];

  for (const cur of candidates) {
    const wasFront = Boolean(prevFront?.has(cur.id));
    const isFront = !isGlobe
      ? true
      : wasFront
        ? cur.sphericalDot >= FRONT_EXIT_DOT
        : cur.sphericalDot >= FRONT_ENTER_DOT;
    frontStatusById.set(cur.id, isFront);

    const box = anchoredCardBox(cur, viewportOffset, dims);
    cardBoxById.set(cur.id, box);
    const distToCenter = Math.hypot(cur.x - centerX, cur.y - centerY);

    // 已选中、正在交互或聚合兜底项进入保护队列，优先保留照片卡
    if (cur.kind === 'cluster' || cur.isSelected || cur.isInteracting) {
      protectedEntries.push({ candidate: cur, distToCenter, isFront, box });
      continue;
    }

    if (!isFront) {
      continue;
    }

    const wasPhoto = Boolean(prevPhoto?.has(cur.id));
    if (
      viewportWidth > 0 &&
      viewportHeight > 0 &&
      !isInsideViewportForPhotoCard(
        cur.x,
        cur.y,
        viewportWidth,
        viewportHeight,
        dims,
        wasPhoto
      )
    ) {
      continue;
    }

    // 避免新选出的照片卡落在主要面板（画廊/抽屉/左菜单）后方
    const screenAnchorX = offsetLeft + cur.x;
    const screenAnchorY = offsetTop + cur.y;
    const boxArea = Math.max(1, rectArea(box));
    let blockedByObstacle = false;
    for (const obs of obstacles) {
      if (pointInsideRect(screenAnchorX, screenAnchorY, obs)) {
        blockedByObstacle = true;
        break;
      }
      if (intersectionArea(box, obs) / boxArea > OBSTACLE_BLOCK_OVERLAP_RATIO) {
        blockedByObstacle = true;
        break;
      }
    }
    if (blockedByObstacle) {
      continue;
    }

    eligible.push({
      candidate: cur,
      distToCenter,
    });
  }

  // 保护卡片按确定优先级排序：选中 > 悬停/聚焦/按压 > 聚合兜底；超出名额或彼此重叠时仍保留，不互相降级
  protectedEntries.sort((a, b) => {
    const rankDelta =
      protectedPriorityRank(a.candidate) - protectedPriorityRank(b.candidate);
    if (rankDelta !== 0) {
      return rankDelta;
    }
    return compareCandidateTieBreakers(a, b);
  });

  const winnerPhotoIds = new Set<string>();
  const acceptedCardBoxes: ScreenObstacleRect[] = [];
  for (const entry of protectedEntries) {
    winnerPhotoIds.add(entry.candidate.id);
    // 仅将位于地球正面的保护卡片矩形纳入重叠检查，避免背面选中项误拦正面候选
    if (entry.isFront) {
      acceptedCardBoxes.push(entry.box);
    }
  }

  // 距地图中心由近到远排序；距离平局时按特殊记忆 → 手记数降序 → ID 升序稳定决胜
  eligible.sort(compareCandidateTieBreakers);

  // 保护卡片占用名额但不截断；剩余名额内按顺序做实际锚定矩形重叠检查，重叠者降级为固定小圆点且不消耗名额
  const remainingSlots = Math.max(0, quota - winnerPhotoIds.size);
  let acceptedOrdinaryCount = 0;
  for (let i = 0; i < eligible.length && acceptedOrdinaryCount < remainingSlots; i += 1) {
    const cur = eligible[i].candidate;
    const box = cardBoxById.get(cur.id);
    if (!box) {
      continue;
    }
    const wasPhoto = Boolean(prevPhoto?.has(cur.id));
    const maxOverlapRatio = wasPhoto
      ? CARD_OVERLAP_EXIT_MAX_RATIO
      : CARD_OVERLAP_ENTER_MAX_RATIO;
    const overlapsAccepted = acceptedCardBoxes.some((accepted) =>
      cardsExceedOverlapRatio(box, accepted, maxOverlapRatio)
    );
    if (overlapsAccepted) {
      continue;
    }
    winnerPhotoIds.add(cur.id);
    acceptedCardBoxes.push(box);
    acceptedOrdinaryCount += 1;
  }

  for (const cur of candidates) {
    const showAsDot = !winnerPhotoIds.has(cur.id);
    const isFront = frontStatusById.get(cur.id) ?? false;
    let occluded = false;
    if (!cur.isSelected) {
      if (showAsDot) {
        const screenX = offsetLeft + cur.x;
        const screenY = offsetTop + cur.y;
        const dotBox: ScreenObstacleRect = {
          left: screenX - 10,
          right: screenX + 10,
          top: screenY - 10,
          bottom: screenY + 10,
        };
        occluded = obstacles.some((obs) => rectsIntersect(dotBox, obs));
      } else {
        const box = cardBoxById.get(cur.id) ?? anchoredCardBox(cur, viewportOffset, dims);
        occluded = obstacles.some((obs) => rectsIntersect(box, obs));
      }
    }
    result.set(cur.id, {
      fanX: 0,
      fanY: 0,
      fanRot: 0,
      occluded,
      showAsDot,
      isFrontCandidate: isFront,
    });
  }

  return result;
}
