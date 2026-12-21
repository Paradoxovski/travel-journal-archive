import type { ScreenObstacleRect } from '../../types/map';

export interface ProjectedMarkerCandidate {
  id: string;
  x: number;
  y: number;
  isFarside: boolean;
  isSelected: boolean;
}

export interface MarkerLayoutAdjustment {
  fanX: number;
  fanY: number;
  fanRot: number;
  occluded: boolean;
}

/** 邻近挂卡触发通用扇形展开的屏幕像素阈值 */
const PROXIMITY_RADIUS_PX = 132;
/** 挂卡本体大致包围盒尺寸（对应 118px 宽 6:5 纯白画廊相纸卡，以底部锚点为基准向上偏移） */
const CARD_HALF_WIDTH = 62;
const CARD_HEIGHT = 128;
const CARD_BOTTOM_GAP = 16;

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

/**
 * 通用屏幕空间照片挂卡碰撞扇形展开 + UI 面板遮挡避让算法
 * - 零硬编码城市坐标：适用于数据库任意数量的真实地点
 * - 对距离 < PROXIMITY_RADIUS_PX 的邻近前半球卡片按相对方位角计算平滑斥力偏移
 * - 同步检测左侧全高度菜单、右侧正常/放大信息窗及 HUD 矩形，遮挡时标记 occluded
 */
export function computeMarkerCollisionLayout(
  candidates: readonly ProjectedMarkerCandidate[],
  obstacles: readonly ScreenObstacleRect[],
  options: {
    zoom: number;
    showPhotos: boolean;
    viewportOffset?: { left: number; top: number };
  }
): Map<string, MarkerLayoutAdjustment> {
  const result = new Map<string, MarkerLayoutAdjustment>();
  const visibleFront = candidates.filter((c) => !c.isFarside);
  const offsetLeft = options.viewportOffset?.left ?? 0;
  const offsetTop = options.viewportOffset?.top ?? 0;

  // 第一遍：对近邻挂卡计算通用斥力扇形偏移（仅在照片挂卡模式且未放至街道级时启用）
  for (let i = 0; i < candidates.length; i += 1) {
    const cur = candidates[i];
    if (cur.isFarside || !options.showPhotos) {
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
      continue;
    }

    let pushX = 0;
    let pushY = 0;
    let neighborCount = 0;

    if (options.zoom < 9.5) {
      for (let j = 0; j < visibleFront.length; j += 1) {
        const other = visibleFront[j];
        if (other.id === cur.id) {
          continue;
        }
        const dx = cur.x - other.x;
        const dy = cur.y - other.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= PROXIMITY_RADIUS_PX) {
          continue;
        }
        neighborCount += 1;
        const strength = (PROXIMITY_RADIUS_PX - dist) / PROXIMITY_RADIUS_PX;
        if (dist < 1) {
          // 坐标极端重合时基于索引给出稳定扇形角度，避免零向量
          const angle = ((i % 6) / 6) * Math.PI * 2 - Math.PI / 2;
          pushX += Math.cos(angle) * strength;
          pushY += Math.sin(angle) * strength;
        } else {
          pushX += (dx / dist) * strength;
          pushY += (dy / dist) * strength;
        }
      }
    }

    let fanX = 0;
    let fanY = 0;
    let fanRot = 0;

    if (neighborCount > 0) {
      const mag = Math.hypot(pushX, pushY) || 1;
      const clampedMag = Math.min(1.4, mag);
      const scale = 34 * clampedMag;
      fanX = Math.max(-52, Math.min(52, Math.round((pushX / mag) * scale)));
      fanY = Math.max(-36, Math.min(14, Math.round((pushY / mag) * scale * 0.65)));
      fanRot = Math.max(-9, Math.min(9, Number(((fanX / 52) * 8).toFixed(1))));
    }

    // 第二遍：检测含扇形偏移后的挂卡包围盒是否被左菜单 / 右抽屉 / HUD 遮挡
    const cardCenterX = offsetLeft + cur.x + fanX;
    const cardBottomY = offsetTop + cur.y - CARD_BOTTOM_GAP + fanY;
    const cardBox: ScreenObstacleRect = {
      left: cardCenterX - CARD_HALF_WIDTH,
      right: cardCenterX + CARD_HALF_WIDTH,
      top: cardBottomY - CARD_HEIGHT,
      bottom: cardBottomY,
    };

    const occluded =
      !cur.isSelected && obstacles.some((obs) => rectsIntersect(cardBox, obs));

    result.set(cur.id, { fanX, fanY, fanRot, occluded });
  }

  return result;
}
