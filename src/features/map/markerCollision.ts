import type { ScreenObstacleRect } from '../../types/map';

export interface ProjectedMarkerCandidate {
  id: string;
  kind: 'location' | 'cluster';
  x: number;
  y: number;
  isFarside: boolean;
  isSelected: boolean;
  /** 当前正被悬停或聚焦的挂卡优先级更高，保持原地不动 */
  isInteracting?: boolean;
  /** 是否包含特殊记忆（用于确定性排序与温和分层） */
  hasSpecial?: boolean;
  /** 已发布手记数（或聚合地点数，用于确定性排序与温和分层） */
  publishedJournalCount?: number;
  /** 球面景深缩放（近大远小 1–0.6）；缺省 1，用于计算当前视觉占位盒。 */
  scale?: number;
}

export type MarkerOcclusionState = 'visible' | 'dodged' | 'occluded';

export interface MarkerLayoutAdjustment {
  /** 卡片本体相对固定地理锚点的水平局部避让偏移（px，严格受限于 ±MAX_LOCAL_OFFSET） */
  fanX: number;
  /** 卡片本体相对固定地理锚点的垂直局部避让偏移（px，严格受限于 ±MAX_LOCAL_OFFSET） */
  fanY: number;
  /** 始终为 0，保持相纸挂卡端正不倾斜 */
  fanRot: number;
  /** 是否处于界面面板重度覆盖态（仅锚点在面板内且避让后重叠仍 > 55% 时为 true） */
  occluded: boolean;
  /** 正交的面板遮挡/避让状态 */
  occlusionState: MarkerOcclusionState;
  /** 温和层级偏移（0–12），用于在密集重叠区区分先后层叠顺序 */
  layerOffset: number;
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

/** 局部避让最大位移上限（严格控制在 28–48px 区间：桌面 44px，紧凑/移动端 32px） */
export const MAX_LOCAL_OFFSET_DESKTOP_PX = 44;
export const MAX_LOCAL_OFFSET_COMPACT_PX = 32;

/** 仅当锚点已落入面板内且局部避让后卡片仍被面板覆盖超过 55% 时，才标记为 occluded */
const PANEL_SEVERE_OCCLUSION_RATIO = 0.55;
/** 触发卡片避让的最小面板或卡片重叠面积比例 */
const MIN_DODGE_OVERLAP_RATIO = 0.04;
/** 迟滞稳定性奖励：偏向保持上一帧已选定的偏移，防止旋转或微小移动时跳动 */
const HYSTERESIS_BONUS = 0.16;

/** 8 个标准方向单位向量（优先向上/左右/斜上，尽量保持卡片位于锚点上方自然阅读区） */
const UNIT_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [-0.866, -0.5],
  [0.866, -0.5],
  [-1, 0],
  [1, 0],
  [-0.707, 0.707],
  [0.707, 0.707],
  [0, 1],
];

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

/**
 * 保留导出以兼容既有外部引用。
 * 当前策略不再对可见照片卡施加自适应数量上限，始终返回无上限值。
 */
export function computeAdaptivePhotoCardLimit(
  viewportWidth: number,
  viewportHeight: number,
  _obstacles: readonly ScreenObstacleRect[],
  _viewportOffset: { left: number; top: number },
  _compact: boolean
): number {
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return 0;
  }
  return Number.MAX_SAFE_INTEGER;
}

function cardBoxWithOffset(
  candidate: ProjectedMarkerCandidate,
  viewportOffset: { left: number; top: number },
  dims: MarkerCardDimensions,
  offsetX: number,
  offsetY: number
): ScreenObstacleRect {
  const safeScale =
    typeof candidate.scale === 'number' && Number.isFinite(candidate.scale)
      ? Math.max(0.1, Math.min(1, candidate.scale))
      : 1;
  const halfW = (dims.width * safeScale) / 2;
  const h = dims.height * safeScale;
  const centerX = viewportOffset.left + candidate.x + offsetX;
  const bottomY = viewportOffset.top + candidate.y - dims.bottomGap + offsetY;
  return {
    left: centerX - halfW,
    right: centerX + halfW,
    top: bottomY - h,
    bottom: bottomY,
  };
}

function buildCandidateOffsets(maxRadius: number): Array<{ x: number; y: number }> {
  const innerRadius = Math.round(maxRadius * 0.54);
  const offsets: Array<{ x: number; y: number }> = [{ x: 0, y: 0 }];
  for (const [ux, uy] of UNIT_DIRECTIONS) {
    offsets.push({
      x: Math.round(ux * innerRadius),
      y: Math.round(uy * innerRadius),
    });
  }
  for (const [ux, uy] of UNIT_DIRECTIONS) {
    offsets.push({
      x: Math.round(ux * maxRadius),
      y: Math.round(uy * maxRadius),
    });
  }
  return offsets;
}

function computePanelOverlapRatio(
  box: ScreenObstacleRect,
  obstacles: readonly ScreenObstacleRect[]
): number {
  if (obstacles.length === 0) {
    return 0;
  }
  const area = Math.max(1, rectArea(box));
  let totalOverlap = 0;
  for (const obs of obstacles) {
    totalOverlap += intersectionArea(box, obs);
  }
  return Math.min(1, totalOverlap / area);
}

function computePlacedCardOverlapRatio(
  box: ScreenObstacleRect,
  placedBoxes: readonly ScreenObstacleRect[]
): number {
  if (placedBoxes.length === 0) {
    return 0;
  }
  const area = Math.max(1, rectArea(box));
  let totalOverlap = 0;
  for (const other of placedBoxes) {
    totalOverlap += intersectionArea(box, other);
  }
  return totalOverlap / area;
}

/**
 * 锚点固定 + 受限多方向局部避让布局引擎：
 * - 地理锚点始终固定在真实经纬度位置，仅对照片卡片本体施加不超过 28–48px 的局部避让偏移
 * - 卡片与卡片碰撞时绝不隐藏、绝不降级为圆点，仅通过局部错位与温和层级偏移提升可读性
 * - 面板遮挡仅在锚点落入面板且局部避让后仍重度覆盖（> 55%）时标记 occluded，面板关闭后自动恢复
 */
export function computeMarkerCollisionLayout(
  candidates: readonly ProjectedMarkerCandidate[],
  obstacles: readonly ScreenObstacleRect[],
  options: {
    showPhotos: boolean;
    viewportOffset?: { left: number; top: number };
    compact?: boolean;
    previousOffsets?: ReadonlyMap<string, { x: number; y: number }>;
  }
): Map<string, MarkerLayoutAdjustment> {
  const result = new Map<string, MarkerLayoutAdjustment>();
  const offsetLeft = options.viewportOffset?.left ?? 0;
  const offsetTop = options.viewportOffset?.top ?? 0;
  const viewportOffset = { left: offsetLeft, top: offsetTop };
  const compact = Boolean(options.compact);
  const dims = compact ? COMPACT_CARD_DIMS : STANDARD_CARD_DIMS;
  const maxRadius = compact
    ? MAX_LOCAL_OFFSET_COMPACT_PX
    : MAX_LOCAL_OFFSET_DESKTOP_PX;

  // 极简点模式（用户主动关闭照片显示）：不偏移，仅判定面板遮挡
  if (!options.showPhotos) {
    for (const cur of candidates) {
      if (cur.isFarside || obstacles.length === 0) {
        result.set(cur.id, {
          fanX: 0,
          fanY: 0,
          fanRot: 0,
          occluded: false,
          occlusionState: 'visible',
          layerOffset: 0,
        });
        continue;
      }
      const screenX = offsetLeft + cur.x;
      const screenY = offsetTop + cur.y;
      const pinBox: ScreenObstacleRect = {
        left: screenX - 18,
        right: screenX + 54,
        top: screenY - 14,
        bottom: screenY + 14,
      };
      const occluded = obstacles.some((obs) => rectsIntersect(pinBox, obs));
      result.set(cur.id, {
        fanX: 0,
        fanY: 0,
        fanRot: 0,
        occluded,
        occlusionState: occluded ? 'occluded' : 'visible',
        layerOffset: 0,
      });
    }
    return result;
  }

  // 确定性优先级排序：选中 > 正在悬停/聚焦 > 特殊记忆 > 手记数降序 > 屏幕下方优先（近景在前） > ID
  const ordered = candidates.slice().sort((a, b) => {
    if (a.isFarside !== b.isFarside) return a.isFarside ? 1 : -1;
    if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
    const aInteract = Boolean(a.isInteracting);
    const bInteract = Boolean(b.isInteracting);
    if (aInteract !== bInteract) return aInteract ? -1 : 1;
    const aSpecial = Boolean(a.hasSpecial);
    const bSpecial = Boolean(b.hasSpecial);
    if (aSpecial !== bSpecial) return aSpecial ? -1 : 1;
    const aCount = a.publishedJournalCount ?? 0;
    const bCount = b.publishedJournalCount ?? 0;
    if (aCount !== bCount) return bCount - aCount;
    if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
    return a.id.localeCompare(b.id);
  });

  const candidateOffsets = buildCandidateOffsets(maxRadius);
  const placedBoxes: ScreenObstacleRect[] = [];
  const totalVisible = ordered.filter((c) => !c.isFarside).length;
  let visibleIndex = 0;

  for (const cur of ordered) {
    if (cur.isFarside) {
      result.set(cur.id, {
        fanX: 0,
        fanY: 0,
        fanRot: 0,
        occluded: false,
        occlusionState: 'visible',
        layerOffset: 0,
      });
      continue;
    }

    const screenX = offsetLeft + cur.x;
    const screenY = offsetTop + cur.y;
    const anchorInObstacle = obstacles.some((obs) =>
      pointInsideRect(screenX, screenY, obs)
    );

    const originBox = cardBoxWithOffset(cur, viewportOffset, dims, 0, 0);
    const originPanelOverlap = computePanelOverlapRatio(originBox, obstacles);
    const originCardOverlap = computePlacedCardOverlapRatio(originBox, placedBoxes);

    // 选中或正在交互的卡片保持原地稳固，不发生跳动
    let chosenOffset = { x: 0, y: 0 };
    let chosenBox = originBox;
    let chosenPanelOverlap = originPanelOverlap;

    const needsAvoidance =
      !cur.isSelected &&
      !cur.isInteracting &&
      (originPanelOverlap > MIN_DODGE_OVERLAP_RATIO ||
        originCardOverlap > MIN_DODGE_OVERLAP_RATIO);

    if (needsAvoidance) {
      const prev = options.previousOffsets?.get(cur.id);
      let bestScore = Number.POSITIVE_INFINITY;

      for (const offset of candidateOffsets) {
        const box =
          offset.x === 0 && offset.y === 0
            ? originBox
            : cardBoxWithOffset(cur, viewportOffset, dims, offset.x, offset.y);
        const panelOverlap = computePanelOverlapRatio(box, obstacles);
        const cardOverlap = computePlacedCardOverlapRatio(box, placedBoxes);
        const distRatio = Math.hypot(offset.x, offset.y) / maxRadius;

        let stabilityBonus = 0;
        if (prev) {
          const deltaPrev = Math.hypot(offset.x - prev.x, offset.y - prev.y);
          if (deltaPrev <= 8) {
            stabilityBonus = HYSTERESIS_BONUS;
          }
        }

        const score =
          panelOverlap * 12.0 +
          cardOverlap * 4.0 +
          distRatio * 0.22 -
          stabilityBonus;

        if (score < bestScore) {
          bestScore = score;
          chosenOffset = offset;
          chosenBox = box;
          chosenPanelOverlap = panelOverlap;
        }
      }
    }

    // 仅当锚点位于面板内部且局部避让后仍被面板重度覆盖（> 55%）时才进入 occluded
    const occluded =
      anchorInObstacle && chosenPanelOverlap > PANEL_SEVERE_OCCLUSION_RATIO;
    const hasOffset = Math.hypot(chosenOffset.x, chosenOffset.y) >= 4;
    const occlusionState: MarkerOcclusionState = occluded
      ? 'occluded'
      : hasOffset
        ? 'dodged'
        : 'visible';

    // 仅将未被面板重度遮挡的卡片纳入已摆放集合，避免被盖住的卡片挤走正常卡片
    if (!occluded) {
      placedBoxes.push(chosenBox);
    }

    // 温和层级偏移（0–12）：高优先级卡片略微靠前，避免重叠区随机穿插
    const layerOffset =
      totalVisible <= 1
        ? 0
        : Math.max(
            0,
            Math.min(
              12,
              Math.round(((totalVisible - 1 - visibleIndex) / (totalVisible - 1)) * 12)
            )
          );
    visibleIndex += 1;

    result.set(cur.id, {
      fanX: chosenOffset.x,
      fanY: chosenOffset.y,
      fanRot: 0,
      occluded,
      occlusionState,
      layerOffset,
    });
  }

  return result;
}
