import type { ScreenObstacleRect } from '../../types/map';

/** 正交状态 1：地球正反面可见性（由 hemisphereDepth 判定） */
export type HemisphereVisibility = 'front' | 'horizon' | 'back';

/** 正交状态 2：与活动 UI 面板（菜单 / 画廊 / 抽屉 / HUD）的遮挡关系 */
export type PanelOcclusionStatus = 'none' | 'partial' | 'covered';

/** 正交状态 3：与其他正面可见卡片的屏幕矩形碰撞状态 */
export type CardCollisionStatus = 'none' | 'overlapped';

/** 正交状态 4：视口名额状态（始终保持 normal，禁止因拥挤隐藏真实地点） */
export type CapacityStatus = 'normal' | 'capped';

/** 暂隐原因（仅允许地球轮廓边缘溢出暂隐，严禁因卡片重叠隐藏正面地点） */
export type TempHiddenReason = 'none' | 'globe-edge';

export interface ProjectedMarkerCandidate {
  id: string;
  kind?: 'location' | 'cluster';
  x: number;
  y: number;
  isFarside: boolean;
  hemisphereVisibility?: HemisphereVisibility;
  isSelected: boolean;
  isInteracting?: boolean;
  hasSpecial?: boolean;
  publishedJournalCount?: number;
  /** 球面景深缩放（近大远小 1–0.6），缺省 1 */
  scale?: number;
}

export interface MarkerLayoutAdjustment {
  /** 卡片本体相对固定地理锚点的水平局部避让偏移（px，严格受限于 ±MAX_LOCAL_OFFSET） */
  fanX: number;
  /** 卡片本体相对固定地理锚点的垂直局部避让偏移（px，严格受限于 ±MAX_LOCAL_OFFSET） */
  fanY: number;
  /** 始终为 0，保持相纸挂卡端正不旋转 */
  fanRot: number;
  /** 正交状态 1：地球正反面可见性 */
  hemisphereVisibility: HemisphereVisibility;
  /** 正交状态 2：面板遮挡状态 */
  panelOcclusion: PanelOcclusionStatus;
  /** 正交状态 3：卡片碰撞状态 */
  cardCollision: CardCollisionStatus;
  /** 正交状态 4：容量状态 */
  capacityStatus: CapacityStatus;
  /** 是否被 UI 面板重度覆盖（用于柔化卡片与禁点透，面板关闭后自动恢复） */
  occluded: boolean;
  /** 仅当卡片位于地平线边缘且主体落在地球轮廓外时暂隐；绝不因碰撞隐藏 */
  temporarilyHidden: boolean;
  hiddenReason: TempHiddenReason;
  /** 温和层级偏移（0–14），避免密集区域层叠混乱 */
  layerOffset: number;
}

interface CardMetrics {
  halfWidth: number;
  height: number;
  bottomGap: number;
  placementStepX: number;
  placementStepY: number;
}

/** 与 markers.css 正式版卡片视觉尺寸严格同步，并复用 origin/main 派生步距（1/4 宽 × 1/3 高） */
const STANDARD_CARD_METRICS: CardMetrics = {
  halfWidth: 59,
  height: 128,
  bottomGap: 16,
  placementStepX: 30,
  placementStepY: 43,
};

const COMPACT_CARD_METRICS: CardMetrics = {
  halfWidth: 46,
  height: 100,
  bottomGap: 12,
  placementStepX: 23,
  placementStepY: 34,
};

/**
 * 受限局部避让最大位移半径（px）：
 * 桌面 180px（约 1.5 倍卡片宽度）、移动端 126px，既能完整铺开江苏 5 处 / 日本 7 处密集区，
 * 又保证卡片紧凑围绕真实地理锚点、绝不无限漂远。
 */
export const MAX_LOCAL_OFFSET_DESKTOP_PX = 180;
export const MAX_LOCAL_OFFSET_COMPACT_PX = 126;

/** 触发面板柔化遮挡的重叠面积比例阈值 */
const PANEL_COVERED_RATIO = 0.35;
const PANEL_PARTIAL_RATIO = 0.04;
/** 触发局部避让与碰撞标记的最小卡片重叠面积比例（近零重叠即主动错开，消除边缘压边） */
const COLLISION_MARK_RATIO = 0.005;
/** 卡片间呼吸安全间隙（px）：碰撞判定盒四周各外扩 4px，使相邻卡片留出清晰白边间距 */
const CARD_SAFE_GAP_PX = 4;
/** 局部外展方向一致性引导权重：让东/西/南/北侧锚点沿各自外展方向展开，避免连接线交叉 */
const DIRECTIONAL_ALIGNMENT_WEIGHT = 0.22;
/** 迟滞稳定性奖励：偏向保持上一帧已选定的稳定偏移，防止拖动/微小缩放后反复横跳 */
const HYSTERESIS_BONUS = 0.36;
/** 视口安全留白（px） */
const VIEWPORT_EDGE_MARGIN_PX = 8;

function rectsIntersect(a: ScreenObstacleRect, b: ScreenObstacleRect): boolean {
  return !(
    a.right < b.left ||
    a.left > b.right ||
    a.bottom < b.top ||
    a.top > b.bottom
  );
}

function intersectionArea(a: ScreenObstacleRect, b: ScreenObstacleRect): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

function rectArea(rect: ScreenObstacleRect): number {
  const w = rect.right - rect.left;
  const h = rect.bottom - rect.top;
  return w > 0 && h > 0 ? w * h : 0;
}

function clampOffsetToRadius(
  offset: { x: number; y: number },
  maxRadius: number
): { x: number; y: number } {
  const dist = Math.hypot(offset.x, offset.y);
  if (!Number.isFinite(dist) || dist <= 0.5) {
    return { x: 0, y: 0 };
  }
  if (dist <= maxRadius) {
    return { x: Math.round(offset.x), y: Math.round(offset.y) };
  }
  const ratio = maxRadius / dist;
  return {
    x: Math.round(offset.x * ratio),
    y: Math.round(offset.y * ratio),
  };
}

/**
 * 复用正式版（origin/main）二维步距网格思路，按距锚点由近及远确定性排序，
 * 并严格约束在有界局部半径 maxRadius 内，避免卡片远离真实地理锚点。
 */
function buildOffsetCandidates(
  metrics: CardMetrics,
  maxRadius: number,
  prev?: { x: number; y: number }
): Array<{ x: number; y: number }> {
  const maxCols = Math.ceil(maxRadius / metrics.placementStepX);
  const maxRows = Math.ceil(maxRadius / metrics.placementStepY);
  const grid: Array<{ x: number; y: number }> = [];
  const seen = new Set<string>();
  const pushUnique = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (seen.has(key)) return;
    seen.add(key);
    grid.push({ x, y });
  };

  pushUnique(0, 0);
  if (prev) {
    const clamped = clampOffsetToRadius(prev, maxRadius);
    pushUnique(clamped.x, clamped.y);
  }

  const ringPoints: Array<{ x: number; y: number }> = [];
  for (let row = -maxRows; row <= maxRows; row += 1) {
    for (let col = -maxCols; col <= maxCols; col += 1) {
      if (row === 0 && col === 0) continue;
      const x = col * metrics.placementStepX;
      const y = row * metrics.placementStepY;
      if (Math.hypot(x, y) <= maxRadius + 1) {
        ringPoints.push({ x, y });
      }
    }
  }
  ringPoints.sort((a, b) => {
    const distDiff = Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y);
    if (Math.abs(distDiff) > 0.5) return distDiff;
    // 优先上方自然阅读区，其次左右对称确定性顺序
    if (a.y !== b.y) return a.y - b.y;
    return a.x - b.x;
  });

  for (const pt of ringPoints) {
    pushUnique(pt.x, pt.y);
  }
  return grid;
}

function computeCardBox(
  candidate: ProjectedMarkerCandidate,
  viewportOffset: { left: number; top: number },
  metrics: CardMetrics,
  offsetX = 0,
  offsetY = 0,
  expandPx = 0
): ScreenObstacleRect {
  const safeScale =
    typeof candidate.scale === 'number' && Number.isFinite(candidate.scale)
      ? Math.max(0.1, Math.min(1, candidate.scale))
      : 1;
  const halfW = metrics.halfWidth * safeScale + expandPx;
  const h = metrics.height * safeScale + expandPx * 2;
  const centerX = viewportOffset.left + candidate.x + offsetX;
  const bottomY =
    viewportOffset.top + candidate.y - metrics.bottomGap + offsetY + expandPx;
  return {
    left: centerX - halfW,
    right: centerX + halfW,
    top: bottomY - h,
    bottom: bottomY,
  };
}

/** 计算每个正面候选相对其近邻锚点聚团的自然外展方向（东偏东、西偏西），降低连接线交叉 */
function computeLocalOutwardDirection(
  cur: ProjectedMarkerCandidate,
  frontCandidates: readonly ProjectedMarkerCandidate[]
): { x: number; y: number } | null {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const other of frontCandidates) {
    if (other.id === cur.id) continue;
    const dist = Math.hypot(other.x - cur.x, other.y - cur.y);
    if (dist <= 200) {
      sumX += other.x;
      sumY += other.y;
      count += 1;
    }
  }
  if (count === 0) return null;
  const dx = cur.x - sumX / count;
  const dy = cur.y - sumY / count;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  return { x: dx / len, y: dy / len };
}

function computePanelOverlapRatio(
  box: ScreenObstacleRect,
  obstacles: readonly ScreenObstacleRect[]
): number {
  if (obstacles.length === 0) return 0;
  const area = Math.max(1, rectArea(box));
  let total = 0;
  for (const obs of obstacles) {
    total += intersectionArea(box, obs);
  }
  return Math.min(1, total / area);
}

function computePlacedCardOverlapStats(
  box: ScreenObstacleRect,
  placedBoxes: readonly ScreenObstacleRect[]
): { totalRatio: number; maxSingleRatio: number } {
  if (placedBoxes.length === 0) {
    return { totalRatio: 0, maxSingleRatio: 0 };
  }
  const area = Math.max(1, rectArea(box));
  let total = 0;
  let maxSingle = 0;
  for (const other of placedBoxes) {
    const overlap = intersectionArea(box, other);
    if (overlap <= 0) continue;
    total += overlap;
    if (overlap > maxSingle) {
      maxSingle = overlap;
    }
  }
  return {
    totalRatio: total / area,
    maxSingleRatio: maxSingle / area,
  };
}

function computeViewportOverflowRatio(
  box: ScreenObstacleRect,
  viewportRect: ScreenObstacleRect | null
): number {
  if (!viewportRect) return 0;
  const area = Math.max(1, rectArea(box));
  const inside = intersectionArea(box, viewportRect);
  return Math.max(0, 1 - inside / area);
}

/** 检测卡片四个角点落在 3D 地球可视轮廓之外的数量 */
function countCornersOutsideGlobe(
  box: ScreenObstacleRect,
  viewportOffset: { left: number; top: number },
  isPointOnGlobeSurface?: (localX: number, localY: number) => boolean
): number {
  if (!isPointOnGlobeSurface) return 0;
  const corners: ReadonlyArray<readonly [number, number]> = [
    [box.left - viewportOffset.left, box.top - viewportOffset.top],
    [box.right - viewportOffset.left, box.top - viewportOffset.top],
    [box.left - viewportOffset.left, box.bottom - viewportOffset.top],
    [box.right - viewportOffset.left, box.bottom - viewportOffset.top],
  ];
  let outside = 0;
  for (const [lx, ly] of corners) {
    if (!isPointOnGlobeSurface(lx, ly)) {
      outside += 1;
    }
  }
  return outside;
}

/** 保留导出以兼容既有调用方；区域分层架构不再通过容量上限隐式砍掉或降级地点 */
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

/**
 * 锚点固定 + 受限屏幕空间局部碰撞避让引擎（Phase 2.5）：
 * 1. 地理锚点严格留在真实经纬度坐标上，绝不移动 Marker 或篡改坐标；
 * 2. 仅对照片挂卡本体施加受限局部屏幕偏移 (fanX, fanY)，保持端正不旋转 (fanRot = 0)；
 * 3. 综合评估：卡片重叠面积、到锚点距离、固定 UI 面板冲突、地球表面边缘、视口边缘与上一帧稳定偏移（迟滞）；
 * 4. 正面可见地点绝不因重叠或拥挤而被静默隐藏或降级为圆点。
 */
export function computeMarkerCollisionLayout(
  candidates: readonly ProjectedMarkerCandidate[],
  obstacles: readonly ScreenObstacleRect[],
  options: {
    zoom?: number;
    showPhotos: boolean;
    viewportOffset?: { left: number; top: number };
    viewportWidth?: number;
    viewportHeight?: number;
    compact?: boolean;
    /** 为 true 时禁用局部碰撞偏移（全球 WORLD 视角挂卡严格固定在地理锚点上不动） */
    disableLocalAvoidance?: boolean;
    previousOffsets?: ReadonlyMap<string, { x: number; y: number }>;
    previousHiddenIds?: ReadonlySet<string>;
    isPointOnGlobeSurface?: (localX: number, localY: number) => boolean;
  }
): Map<string, MarkerLayoutAdjustment> {
  const result = new Map<string, MarkerLayoutAdjustment>();
  const offsetLeft = options.viewportOffset?.left ?? 0;
  const offsetTop = options.viewportOffset?.top ?? 0;
  const viewportOffset = { left: offsetLeft, top: offsetTop };
  const compact = Boolean(options.compact);
  const metrics = compact ? COMPACT_CARD_METRICS : STANDARD_CARD_METRICS;
  const maxRadius = compact
    ? MAX_LOCAL_OFFSET_COMPACT_PX
    : MAX_LOCAL_OFFSET_DESKTOP_PX;

  const viewportRect: ScreenObstacleRect | null =
    typeof options.viewportWidth === 'number' &&
    options.viewportWidth > 0 &&
    typeof options.viewportHeight === 'number' &&
    options.viewportHeight > 0
      ? {
          left: offsetLeft + VIEWPORT_EDGE_MARGIN_PX,
          top: offsetTop + VIEWPORT_EDGE_MARGIN_PX,
          right: offsetLeft + options.viewportWidth - VIEWPORT_EDGE_MARGIN_PX,
          bottom: offsetTop + options.viewportHeight - VIEWPORT_EDGE_MARGIN_PX,
        }
      : null;

  // 极简点模式：不偏移，仅判定面板遮挡
  if (!options.showPhotos) {
    for (const cur of candidates) {
      const hemi: HemisphereVisibility =
        cur.hemisphereVisibility ?? (cur.isFarside ? 'back' : 'front');
      if (cur.isFarside || hemi === 'back') {
        result.set(cur.id, {
          fanX: 0,
          fanY: 0,
          fanRot: 0,
          hemisphereVisibility: 'back',
          panelOcclusion: 'none',
          cardCollision: 'none',
          capacityStatus: 'normal',
          occluded: false,
          temporarilyHidden: false,
          hiddenReason: 'none',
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
      const hitPanel = obstacles.some((obs) => rectsIntersect(pinBox, obs));
      result.set(cur.id, {
        fanX: 0,
        fanY: 0,
        fanRot: 0,
        hemisphereVisibility: hemi,
        panelOcclusion: hitPanel ? 'covered' : 'none',
        cardCollision: 'none',
        capacityStatus: 'normal',
        occluded: hitPanel,
        temporarilyHidden: false,
        hiddenReason: 'none',
        layerOffset: 0,
      });
    }
    return result;
  }

  // 确定性优先级排序：
  // - 全球态（disableLocalAvoidance=true）：采用南前北后自然空间叠层（屏幕 y 降序优先），避免北侧高卡片将南侧小国整张盖住
  // - 内部浏览态：保持 选中 > 正在交互 > 精选 > 手记数降序 > 屏幕下方优先 > ID
  const ordered = candidates.slice().sort((a, b) => {
    const aBack = a.isFarside || a.hemisphereVisibility === 'back';
    const bBack = b.isFarside || b.hemisphereVisibility === 'back';
    if (aBack !== bBack) return aBack ? 1 : -1;
    if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
    const aInt = Boolean(a.isInteracting);
    const bInt = Boolean(b.isInteracting);
    if (aInt !== bInt) return aInt ? -1 : 1;
    if (options.disableLocalAvoidance) {
      if (Math.abs(a.y - b.y) > 2) return b.y - a.y;
    }
    const aSpec = Boolean(a.hasSpecial);
    const bSpec = Boolean(b.hasSpecial);
    if (aSpec !== bSpec) return aSpec ? -1 : 1;
    const aCnt = a.publishedJournalCount ?? 0;
    const bCnt = b.publishedJournalCount ?? 0;
    if (aCnt !== bCnt) return bCnt - aCnt;
    if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
    return a.id.localeCompare(b.id);
  });

  const placedBoxes: ScreenObstacleRect[] = [];
  const frontCandidates = ordered.filter(
    (c) => !(c.isFarside || c.hemisphereVisibility === 'back')
  );
  const frontTotal = frontCandidates.length;
  let frontIdx = 0;

  for (const cur of ordered) {
    const hemi: HemisphereVisibility =
      cur.hemisphereVisibility ?? (cur.isFarside ? 'back' : 'front');

    // 地球背面严格不可见，不参与正面碰撞盒占用
    if (cur.isFarside || hemi === 'back') {
      result.set(cur.id, {
        fanX: 0,
        fanY: 0,
        fanRot: 0,
        hemisphereVisibility: 'back',
        panelOcclusion: 'none',
        cardCollision: 'none',
        capacityStatus: 'normal',
        occluded: false,
        temporarilyHidden: false,
        hiddenReason: 'none',
        layerOffset: 0,
      });
      continue;
    }

    const prevRaw = options.previousOffsets?.get(cur.id);
    const prevClamped = prevRaw
      ? clampOffsetToRadius(prevRaw, maxRadius)
      : undefined;

    const originBox = computeCardBox(cur, viewportOffset, metrics, 0, 0);
    const originPaddedBox = computeCardBox(
      cur,
      viewportOffset,
      metrics,
      0,
      0,
      CARD_SAFE_GAP_PX
    );
    const originPanelOverlap = computePanelOverlapRatio(originBox, obstacles);
    const originCardStats = computePlacedCardOverlapStats(
      originPaddedBox,
      placedBoxes
    );
    const originCardOverlap = originCardStats.totalRatio;
    const originViewportOut = computeViewportOverflowRatio(
      originBox,
      viewportRect
    );
    const originOutGlobe = countCornersOutsideGlobe(
      originBox,
      viewportOffset,
      options.isPointOnGlobeSurface
    );

    let chosenOffset = { x: 0, y: 0 };
    let chosenBox = originBox;
    let chosenPaddedBox = originPaddedBox;
    let chosenPanelOverlap = originPanelOverlap;
    let chosenCardOverlap = originCardOverlap;
    let chosenOutGlobe = originOutGlobe;

    if (options.disableLocalAvoidance) {
      // 全球态（WORLD）：所有挂卡严格固定在地理锚点上，不产生任何动态偏移与连接线
      chosenOffset = { x: 0, y: 0 };
      chosenBox = originBox;
      chosenPaddedBox = originPaddedBox;
      chosenPanelOverlap = originPanelOverlap;
      chosenCardOverlap = originCardOverlap;
      chosenOutGlobe = originOutGlobe;
    } else if (cur.isInteracting || cur.isSelected) {
      // 悬停/聚焦或选中期间锁定当前稳定偏移，绝不从指针下方跳走，周边卡片主动避让
      chosenOffset = prevClamped ?? { x: 0, y: 0 };
      chosenBox =
        chosenOffset.x === 0 && chosenOffset.y === 0
          ? originBox
          : computeCardBox(
              cur,
              viewportOffset,
              metrics,
              chosenOffset.x,
              chosenOffset.y
            );
      chosenPaddedBox =
        chosenOffset.x === 0 && chosenOffset.y === 0
          ? originPaddedBox
          : computeCardBox(
              cur,
              viewportOffset,
              metrics,
              chosenOffset.x,
              chosenOffset.y,
              CARD_SAFE_GAP_PX
            );
      chosenPanelOverlap = computePanelOverlapRatio(chosenBox, obstacles);
      chosenCardOverlap = computePlacedCardOverlapStats(
        chosenPaddedBox,
        placedBoxes
      ).totalRatio;
      chosenOutGlobe = countCornersOutsideGlobe(
        chosenBox,
        viewportOffset,
        options.isPointOnGlobeSurface
      );
    } else {
      const hasConflictAtOrigin =
        originCardOverlap >= COLLISION_MARK_RATIO ||
        originPanelOverlap >= PANEL_PARTIAL_RATIO ||
        originViewportOut > 0.04 ||
        originOutGlobe >= 2;

      if (hasConflictAtOrigin) {
        const outwardDir = computeLocalOutwardDirection(cur, frontCandidates);
        const candidateOffsets = buildOffsetCandidates(
          metrics,
          maxRadius,
          prevClamped
        );
        let bestScore = Number.POSITIVE_INFINITY;

        for (const offset of candidateOffsets) {
          const box =
            offset.x === 0 && offset.y === 0
              ? originBox
              : computeCardBox(cur, viewportOffset, metrics, offset.x, offset.y);
          const paddedBox =
            offset.x === 0 && offset.y === 0
              ? originPaddedBox
              : computeCardBox(
                  cur,
                  viewportOffset,
                  metrics,
                  offset.x,
                  offset.y,
                  CARD_SAFE_GAP_PX
                );
          const panelOverlap = computePanelOverlapRatio(box, obstacles);
          const cardStats = computePlacedCardOverlapStats(
            paddedBox,
            placedBoxes
          );
          const cardOverlap = cardStats.totalRatio;
          const viewportOut = computeViewportOverflowRatio(box, viewportRect);
          const outGlobe = countCornersOutsideGlobe(
            box,
            viewportOffset,
            options.isPointOnGlobeSurface
          );
          const offsetLen = Math.hypot(offset.x, offset.y);
          const distRatio = offsetLen / maxRadius;
          const downwardPenalty = offset.y > 0 ? 0.08 : 0;

          // 外展方向引导：东侧锚点优先偏东、西侧锚点优先偏西，减少连接线交叉
          let directionPenalty = 0;
          if (outwardDir && offsetLen > 1) {
            const dot =
              (offset.x * outwardDir.x + offset.y * outwardDir.y) / offsetLen;
            directionPenalty = -dot * DIRECTIONAL_ALIGNMENT_WEIGHT;
          }

          let stabilityBonus = 0;
          if (prevClamped) {
            const deltaPrev = Math.hypot(
              offset.x - prevClamped.x,
              offset.y - prevClamped.y
            );
            if (deltaPrev <= 16) {
              stabilityBonus = HYSTERESIS_BONUS * (1 - deltaPrev / 20);
            }
          }

          // 重罚地球轮廓外溢与面板/视口越界，优先在地球可视表面内找到低重叠且靠近锚点的稳定位
          const score =
            panelOverlap * 16.0 +
            viewportOut * 14.0 +
            outGlobe * 12.0 +
            cardOverlap * 9.0 +
            cardStats.maxSingleRatio * 8.0 +
            distRatio * 0.45 +
            downwardPenalty +
            directionPenalty -
            stabilityBonus;

          if (score < bestScore - 1e-6) {
            bestScore = score;
            chosenOffset = offset;
            chosenBox = box;
            chosenPaddedBox = paddedBox;
            chosenPanelOverlap = panelOverlap;
            chosenCardOverlap = cardOverlap;
            chosenOutGlobe = outGlobe;
          }
        }
      }
    }

    const panelOcclusion: PanelOcclusionStatus =
      chosenPanelOverlap >= PANEL_COVERED_RATIO
        ? 'covered'
        : chosenPanelOverlap >= PANEL_PARTIAL_RATIO
          ? 'partial'
          : 'none';
    const occluded = panelOcclusion === 'covered';

    const cardCollision: CardCollisionStatus =
      chosenCardOverlap >= COLLISION_MARK_RATIO ? 'overlapped' : 'none';

    // 全球 WORLD 态由 hemisphereDepth 控制边缘半透明与背面隐藏，绝不用 tja-is-temp-hidden 直接抹掉；
    // 内部浏览态仅允许地平线轮廓外溢暂隐，严禁因卡片重叠隐藏任何正面地点
    const temporarilyHidden =
      !options.disableLocalAvoidance &&
      !cur.isSelected &&
      !cur.isInteracting &&
      hemi === 'horizon' &&
      chosenOutGlobe >= 3;
    const hiddenReason: TempHiddenReason = temporarilyHidden
      ? 'globe-edge'
      : 'none';

    if (!temporarilyHidden) {
      placedBoxes.push(chosenPaddedBox);
    }

    const layerOffset = cur.isSelected
      ? 14
      : cur.isInteracting
        ? 13
        : Math.max(
            0,
            Math.min(
              12,
              Math.round(
                ((frontTotal - frontIdx) / Math.max(1, frontTotal)) * 12
              )
            )
          );
    frontIdx += 1;

    result.set(cur.id, {
      fanX: chosenOffset.x,
      fanY: chosenOffset.y,
      fanRot: 0,
      hemisphereVisibility: hemi,
      panelOcclusion,
      cardCollision,
      capacityStatus: 'normal',
      occluded,
      temporarilyHidden,
      hiddenReason,
      layerOffset,
    });
  }

  return result;
}
