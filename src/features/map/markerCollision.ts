import type { ScreenObstacleRect } from '../../types/map';

export interface ProjectedMarkerCandidate {
  id: string;
  x: number;
  y: number;
  isFarside: boolean;
  isSelected: boolean;
  /** 球面景深缩放（近大远小 1–0.6）；缺省 1，避让盒随视觉尺寸同步缩放。 */
  scale?: number;
}

export interface MarkerLayoutAdjustment {
  fanX: number;
  fanY: number;
  fanRot: number;
  occluded: boolean;
}

interface MarkerCardMetrics {
  boundHalfWidth: number;
  boundHeight: number;
  bottomGap: number;
  allowedOverlapArea: number;
  placementStepX: number;
  placementStepY: number;
  maxRotationDeg: number;
}

const CARD_MAX_ROTATION_DEG = 7;

/**
 * 由相纸卡本体尺寸派生旋转包围盒与候选位移步距。
 * COMPACT 对应 markers.css 的 @media (max-width: 768px) 尺寸；两边改动需同步。
 */
function createMarkerCardMetrics(
  width: number,
  height: number,
  bottomGap: number
): MarkerCardMetrics {
  const maxRotationRad = (CARD_MAX_ROTATION_DEG * Math.PI) / 180;
  // 旋转后的挂卡 AABB 仍不越过碰撞间距，保证扇形边缘不会因旋转重新互相压住
  const boundHalfWidth =
    Math.ceil(
      (width * Math.cos(maxRotationRad) + height * Math.sin(maxRotationRad)) / 2
    ) + 1;
  const boundHeight =
    Math.ceil(width * Math.sin(maxRotationRad) + height * Math.cos(maxRotationRad)) + 2;
  const boundArea = boundHalfWidth * 2 * boundHeight;
  return {
    boundHalfWidth,
    boundHeight,
    bottomGap,
    allowedOverlapArea: boundArea * 0.3,
    // 约为卡片完整占位宽度的 1/4 与高度的 1/3，允许克制的部分交叠换取更贴近锚点的排布
    placementStepX: Math.ceil(boundHalfWidth / 2),
    placementStepY: Math.ceil(boundHeight / 3),
    maxRotationDeg: CARD_MAX_ROTATION_DEG,
  };
}

const STANDARD_CARD_METRICS = createMarkerCardMetrics(118, 128, 16);
const COMPACT_CARD_METRICS = createMarkerCardMetrics(92, 100, 12);
const EXCESS_OVERLAP_PENALTY = 1.5;
const ALLOWED_OVERLAP_TIEBREAK = 0.003;
const OBSTACLE_OVERLAP_PENALTY = 4;
const OFFSCREEN_AREA_PENALTY = 40;
const OFFSCREEN_DISTANCE_PENALTY = 25;

function scaleMarkerCardMetrics(
  metrics: MarkerCardMetrics,
  scale: number | undefined
): MarkerCardMetrics {
  const safeScale =
    typeof scale === 'number' && Number.isFinite(scale)
      ? Math.max(0.1, Math.min(1, scale))
      : 1;
  if (safeScale === 1) {
    return metrics;
  }
  return {
    ...metrics,
    boundHalfWidth: metrics.boundHalfWidth * safeScale,
    boundHeight: metrics.boundHeight * safeScale,
    allowedOverlapArea: metrics.allowedOverlapArea * safeScale * safeScale,
  };
}

interface OffsetCandidate {
  x: number;
  y: number;
}

function rectsIntersect(
  a: ScreenObstacleRect,
  b: ScreenObstacleRect
): boolean {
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

function outsideArea(
  box: ScreenObstacleRect,
  viewportOffset: { left: number; top: number },
  viewportWidth: number | undefined,
  viewportHeight: number | undefined
): number {
  if (!viewportWidth || !viewportHeight) {
    return 0;
  }
  const left = viewportOffset.left;
  const top = viewportOffset.top;
  const right = left + viewportWidth;
  const bottom = top + viewportHeight;
  const visibleWidth = Math.max(0, Math.min(box.right, right) - Math.max(box.left, left));
  const visibleHeight = Math.max(0, Math.min(box.bottom, bottom) - Math.max(box.top, top));
  const boxArea = (box.right - box.left) * (box.bottom - box.top);
  return Math.max(0, boxArea - visibleWidth * visibleHeight);
}

function outsideDistance(
  box: ScreenObstacleRect,
  viewportOffset: { left: number; top: number },
  viewportWidth: number | undefined,
  viewportHeight: number | undefined
): number {
  if (!viewportWidth || !viewportHeight) {
    return 0;
  }
  const viewportRight = viewportOffset.left + viewportWidth;
  const viewportBottom = viewportOffset.top + viewportHeight;
  const dx =
    box.right < viewportOffset.left
      ? viewportOffset.left - box.right
      : box.left > viewportRight
        ? box.left - viewportRight
        : 0;
  const dy =
    box.bottom < viewportOffset.top
      ? viewportOffset.top - box.bottom
      : box.top > viewportBottom
        ? box.top - viewportBottom
        : 0;
  return Math.hypot(dx, dy);
}

/**
 * 生成围绕地点的候选位移，按离原锚点的距离从近到远尝试。
 * 行/列距离来自旋转后的卡片包围盒，因此初选位置就可以做到零重叠而非仅仅是“略微推开”。
 */
function buildOffsetCandidates(
  markerCount: number,
  viewportWidth: number | undefined,
  cardMetrics: MarkerCardMetrics
): OffsetCandidate[] {
  const cols = Math.min(
    48,
    Math.max(
      16,
      Math.ceil(Math.sqrt(Math.max(1, markerCount))) * 2 + 2,
      viewportWidth ? Math.ceil(viewportWidth / cardMetrics.placementStepX) + 4 : 0
    )
  );
  const rows = Math.min(
    18,
    Math.max(8, Math.ceil(Math.max(1, markerCount) / 2) + 4)
  );
  const candidates: OffsetCandidate[] = [];
  for (let row = -rows; row <= rows; row += 1) {
    for (let col = -cols; col <= cols; col += 1) {
      candidates.push({
        x: col * cardMetrics.placementStepX,
        y: row * cardMetrics.placementStepY,
      });
    }
  }
  return candidates.sort((a, b) => {
    const distance = Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y);
    if (Math.abs(distance) > 0.001) {
      return distance;
    }
    // 等距候选统一先左后右、先横后纵，保证同帧/不同设备上的排列完全确定。
    if (a.y !== b.y) {
      return a.y - b.y;
    }
    return a.x - b.x;
  });
}

function cardBoxAt(
  candidate: ProjectedMarkerCandidate,
  offsetX: number,
  offsetY: number,
  viewportOffset: { left: number; top: number },
  cardMetrics: MarkerCardMetrics
): ScreenObstacleRect {
  const centerX = viewportOffset.left + candidate.x + offsetX;
  const bottomY = viewportOffset.top + candidate.y - cardMetrics.bottomGap + offsetY;
  return {
    left: centerX - cardMetrics.boundHalfWidth,
    right: centerX + cardMetrics.boundHalfWidth,
    top: bottomY - cardMetrics.boundHeight,
    bottom: bottomY,
  };
}

function rotationForOffset(offsetX: number, cardMetrics: MarkerCardMetrics): number {
  const degrees =
    (offsetX / (cardMetrics.boundHalfWidth * 2)) * cardMetrics.maxRotationDeg;
  return Math.max(
    -cardMetrics.maxRotationDeg,
    Math.min(cardMetrics.maxRotationDeg, Number(degrees.toFixed(1)))
  );
}

/**
 * 通用屏幕空间挂卡避让布局（覆盖所有缩放级别，不再在高倍率下锁死叠在锚点上方）
 * - 先放置选中挂卡，再按地点原始稳定顺序放置其余前半球挂卡，最后放置半透明背侧挂卡
 * - 对每个挂卡，在围绕真实锚点的二维候选位移中选择：优先与已放置挂卡零重叠，
 *   其次最小化重叠面积/出屏面积，最后最小化离锚点距离
 * - 背侧挂卡罗盘投影常落在右缘面板之下；本层也把它们横向/纵向移入无遮挡视野，点击后由相机飞往真实地点
 * - 输出仍只是相纸 frame 的 GPU translate/rotate（锚点保持真实经纬度），不改动 Marker Root
 * - 左菜单、右画廊/档案窗与 HUD 计入障碍代价；无法避开的覆盖仍标记 occluded 做柔化
 */
export function computeMarkerCollisionLayout(
  candidates: readonly ProjectedMarkerCandidate[],
  obstacles: readonly ScreenObstacleRect[],
  options: {
    zoom: number;
    showPhotos: boolean;
    viewportOffset?: { left: number; top: number };
    viewportWidth?: number;
    viewportHeight?: number;
    /** 手机窄屏：使用 92px 紧凑相纸卡及其包围盒，与 markers.css 的移动端媒体查询同步 */
    compact?: boolean;
  }
): Map<string, MarkerLayoutAdjustment> {
  const result = new Map<string, MarkerLayoutAdjustment>();
  const offsetLeft = options.viewportOffset?.left ?? 0;
  const offsetTop = options.viewportOffset?.top ?? 0;
  const viewportOffset = { left: offsetLeft, top: offsetTop };
  const baseCardMetrics = options.compact ? COMPACT_CARD_METRICS : STANDARD_CARD_METRICS;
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
      result.set(cur.id, { fanX: 0, fanY: 0, fanRot: 0, occluded });
    }
    return result;
  }

  const selectedCandidates = candidates.filter((c) => c.isSelected);
  const frontCandidates = candidates.filter((c) => !c.isSelected && !c.isFarside);
  const farsideCandidates = candidates.filter((c) => !c.isSelected && c.isFarside);
  const placementOrder = [...selectedCandidates, ...frontCandidates, ...farsideCandidates];

  {
    const placedBoxes: ScreenObstacleRect[] = [];
    const placedCoveredAreas: number[] = [];
    const placedAllowedAreas: number[] = [];
    const offsetCandidates = buildOffsetCandidates(
      candidates.length,
      options.viewportWidth,
      baseCardMetrics
    );

    for (const cur of placementOrder) {
      // 近大远小之后，远景挂卡的占位盒与允许交叠面积同步缩小；候选位移网格沿用平台基准档。
      const cardMetrics = scaleMarkerCardMetrics(baseCardMetrics, cur.scale);
      let best = offsetCandidates[0] ?? { x: 0, y: 0 };
      let bestBox = cardBoxAt(cur, best.x, best.y, viewportOffset, cardMetrics);
      let bestScore = Number.POSITIVE_INFINITY;

      for (const candidateOffset of offsetCandidates) {
        const box = cardBoxAt(
          cur,
          candidateOffset.x,
          candidateOffset.y,
          viewportOffset,
          cardMetrics
        );
        let newCardOverlapArea = 0;
        let excessOverlapArea = 0;
        for (let i = 0; i < placedBoxes.length; i += 1) {
          const area = intersectionArea(box, placedBoxes[i]);
          if (area <= 0) {
            continue;
          }
          newCardOverlapArea += area;
          const previousCovered = placedCoveredAreas[i];
          const allowedOverlap = placedAllowedAreas[i];
          const excessBefore = Math.max(0, previousCovered - allowedOverlap);
          const excessAfter = Math.max(
            0,
            previousCovered + area - allowedOverlap
          );
          excessOverlapArea += excessAfter - excessBefore;
        }
        excessOverlapArea += Math.max(
          0,
          newCardOverlapArea - cardMetrics.allowedOverlapArea
        );
        const offscreenArea = outsideArea(
          box,
          viewportOffset,
          options.viewportWidth,
          options.viewportHeight
        );
        const offscreenDistance = outsideDistance(
          box,
          viewportOffset,
          options.viewportWidth,
          options.viewportHeight
        );
        let obstacleOverlapArea = 0;
        for (const obstacle of obstacles) {
          obstacleOverlapArea += intersectionArea(box, obstacle);
        }
        const score =
          excessOverlapArea * EXCESS_OVERLAP_PENALTY +
          newCardOverlapArea * ALLOWED_OVERLAP_TIEBREAK +
          obstacleOverlapArea * OBSTACLE_OVERLAP_PENALTY +
          offscreenArea * OFFSCREEN_AREA_PENALTY +
          offscreenDistance * OFFSCREEN_DISTANCE_PENALTY +
          Math.hypot(candidateOffset.x, candidateOffset.y);
        if (score < bestScore) {
          bestScore = score;
          best = candidateOffset;
          bestBox = box;
        }
      }

      let totalNewCardOverlap = 0;
      for (let i = 0; i < placedBoxes.length; i += 1) {
        const area = intersectionArea(bestBox, placedBoxes[i]);
        if (area > 0) {
          totalNewCardOverlap += area;
          placedCoveredAreas[i] += area;
        }
      }
      placedBoxes.push(bestBox);
      placedCoveredAreas.push(totalNewCardOverlap);
      placedAllowedAreas.push(cardMetrics.allowedOverlapArea);
      const occluded =
        !cur.isSelected && obstacles.some((obs) => rectsIntersect(bestBox, obs));
      result.set(cur.id, {
        fanX: best.x,
        fanY: best.y,
        fanRot: rotationForOffset(best.x, cardMetrics),
        occluded,
      });
    }
  }

  return result;
}
