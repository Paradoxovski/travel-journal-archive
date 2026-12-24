import type { ScreenObstacleRect } from '../../types/map';

export interface ProjectedMarkerCandidate {
  id: string;
  kind: 'location' | 'cluster';
  x: number;
  y: number;
  isFarside: boolean;
  isSelected: boolean;
  /** 球面景深缩放（近大远小 1–0.6）；缺省 1，用于计算当前视觉占位盒。 */
  scale?: number;
}

export interface MarkerLayoutAdjustment {
  fanX: number;
  fanY: number;
  fanRot: number;
  /** 是否被活动界面面板（菜单、画廊、地点抽屉、聚合列表等）覆盖 */
  occluded: boolean;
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

/** 卡片单槽位相对本体宽高的呼吸倍率（供自适应名额估算画面密度） */
const CARD_SLOT_WIDTH_MULTIPLIER = 2.6;
const CARD_SLOT_HEIGHT_MULTIPLIER = 2.4;
const MAX_ADAPTIVE_PHOTO_CARDS = 16;

/** 若卡片与界面面板重叠面积超过自身 25% 或锚点直接落入面板，则标记为面板遮挡 */
const PANEL_OCCLUSION_OVERLAP_RATIO = 0.25;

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

/** 根据地图可用显示区域与卡片实际尺寸估算当前视口的自适应照片卡参考名额 */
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
    return 1;
  }
  const slotArea =
    dims.width *
    CARD_SLOT_WIDTH_MULTIPLIER *
    (dims.height * CARD_SLOT_HEIGHT_MULTIPLIER);
  const rawCount = Math.floor(usableArea / slotArea);
  return Math.max(2, Math.min(MAX_ADAPTIVE_PHOTO_CARDS, rawCount));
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

/**
 * 锚定式界面面板遮挡判定：
 * - 始终保持 fanX = 0 / fanY = 0 / fanRot = 0，绝不通过移动卡片绕开面板或消除重叠
 * - 照片模式下不再因名额或重叠把地点降级为小圆点，密集地点统一由 clusterEngine 坐标聚合承接
 * - 被活动面板（左菜单、旅图画廊、地点档案抽屉、聚合地点列表、底部控件）覆盖的挂卡标记 occluded，
 *   保留真实坐标与数据，避免抢占面板点击，面板关闭后自动恢复
 */
export function computeMarkerCollisionLayout(
  candidates: readonly ProjectedMarkerCandidate[],
  obstacles: readonly ScreenObstacleRect[],
  options: {
    showPhotos: boolean;
    viewportOffset?: { left: number; top: number };
    compact?: boolean;
  }
): Map<string, MarkerLayoutAdjustment> {
  const result = new Map<string, MarkerLayoutAdjustment>();
  const offsetLeft = options.viewportOffset?.left ?? 0;
  const offsetTop = options.viewportOffset?.top ?? 0;
  const viewportOffset = { left: offsetLeft, top: offsetTop };
  const dims = options.compact ? COMPACT_CARD_DIMS : STANDARD_CARD_DIMS;

  for (const cur of candidates) {
    if (obstacles.length === 0) {
      result.set(cur.id, {
        fanX: 0,
        fanY: 0,
        fanRot: 0,
        occluded: false,
      });
      continue;
    }

    const screenX = offsetLeft + cur.x;
    const screenY = offsetTop + cur.y;
    let occluded = false;

    if (!options.showPhotos) {
      const pinBox: ScreenObstacleRect = {
        left: screenX - 18,
        right: screenX + 54,
        top: screenY - 14,
        bottom: screenY + 14,
      };
      occluded = obstacles.some((obs) => rectsIntersect(pinBox, obs));
    } else {
      const box = anchoredCardBox(cur, viewportOffset, dims);
      const area = Math.max(1, rectArea(box));
      for (const obs of obstacles) {
        if (
          pointInsideRect(screenX, screenY, obs) ||
          intersectionArea(box, obs) / area > PANEL_OCCLUSION_OVERLAP_RATIO
        ) {
          occluded = true;
          break;
        }
      }
    }

    result.set(cur.id, {
      fanX: 0,
      fanY: 0,
      fanRot: 0,
      occluded,
    });
  }

  return result;
}
