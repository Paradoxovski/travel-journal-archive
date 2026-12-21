import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import styles from './AdminGuideTour.module.css';

interface SpotlightStep {
  id: string;
  route: string;
  selector: string;
  title: string;
  desc: string;
  actionTip: string;
  preferredSide?: 'right' | 'left' | 'bottom' | 'top';
}

const SPOTLIGHT_STEPS: readonly SpotlightStep[] = [
  {
    id: 'sidebar',
    route: '/admin',
    selector: '[data-tour="sidebar-nav"]',
    title: '从这里切换五大管理模块',
    desc: '左侧栏贯穿整个后台：按「旅程 → 地点 → 媒体 → 手记」的顺序整理旅行内容最顺手。随时可点击左下「后台使用引导」重看本教程。',
    actionTip: '接下来我将自动带你逐页走一遍每个真实功能区，全程安全不会改动任何数据。',
    preferredSide: 'right',
  },
  {
    id: 'dashboard',
    route: '/admin',
    selector: '[data-tour="dashboard-stats"]',
    title: '实时馆藏概览与授权提醒',
    desc: '这里汇总了云端已发布手记、草稿、旅程、地点与媒体总数；下方会自动列出仍处于 pending 待授权状态的手记，防止漏发。',
    actionTip: '注意：数据库层已强制拦截 pending 手记，未确认授权前绝不会被公开。',
    preferredSide: 'bottom',
  },
  {
    id: 'trips',
    route: '/admin/trips',
    selector: '[data-tour="trips-form"]',
    title: '创建旅程并编排地球轨迹',
    desc: '在这里填写旅程标题、起止日期并设为已发布；保存后在右侧为旅程逐个添加途经站点，调整顺序即可在 3D 地球上自动画出虚线轨迹。',
    actionTip: '站点排序走单事务数据库重排 RPC，连续调整顺序也绝不会冲突。',
    preferredSide: 'right',
  },
  {
    id: 'location-search',
    route: '/admin/locations',
    selector: '[data-tour="location-geo-search"]',
    title: '国内直连搜中文地名 + 双底图拖针',
    desc: '已切换为国内网络可正常访问的地理编码与地图服务（标准 WGS-84 零偏移）。输入「京都清水寺」「成都」点击搜索，即可一键填入国家、地区 / 区域与坐标。',
    actionTip: '小地图右上角可自由切换「街道地形 / 卫星影像」，点击地图或拖动红色坐标针即可精确微调。',
    preferredSide: 'right',
  },
  {
    id: 'journals-form',
    route: '/admin/journals',
    selector: '[data-tour="journals-form"]',
    title: '新建手记、关联多地点与设置特殊记忆',
    desc: '在这里填写手记基础信息，可将一篇手记同时关联到多个地点并勾选主地点；把节点类型选为 special 就能解锁影院级回忆闪回。',
    actionTip: '确认授权状态为 self 或 authorized 后，即可切换为 published 公开展示。',
    preferredSide: 'right',
  },
  {
    id: 'journals-list',
    route: '/admin/journals',
    selector: '[data-tour="journals-list"]',
    title: '进入 4 类块图文编辑器与崩溃恢复',
    desc: '在右侧手记列表点击任意一篇的「编辑正文」，即可自由编排小标题、段落、单图与双图并排，并实时同步预览最终阅读效果。',
    actionTip: '编辑未保存时系统会自动将草稿落盘到浏览器 IndexedDB，意外刷新也会提示一键恢复。',
    preferredSide: 'left',
  },
  {
    id: 'media-batch',
    route: '/admin/media',
    selector: '[data-tour="media-batch-upload"]',
    title: '一次拖入多张照片批量上传',
    desc: '把多张旅行照片直接拖进这个虚线框（或一次多选），队列会以 2 并发自动校正 EXIF 朝向、剥离 GPS 隐私并生成双规格 WebP。',
    actionTip: '上传前如果选中了某个文件夹（或子文件夹），新照片会自动归入该目录，且不会在主页面铺开任务列表遮挡照片。',
    preferredSide: 'bottom',
  },
  {
    id: 'media-upload-drawer',
    route: '/admin/media',
    selector: '[data-tour="media-upload-drawer"]',
    title: '右侧可拉出上传进度橱窗',
    desc: '上传任务统一收纳在右侧贴边橱窗中：收回态也能在侧边实时查看总进度条与完成/失败数量提示；点击把手拉出即可查看每张状态并单独重试。',
    actionTip: '既随时掌握批量上传进度，又不遮挡你整理下方照片网格的视野。',
    preferredSide: 'left',
  },
  {
    id: 'media-folders',
    route: '/admin/media',
    selector: '[data-tour="media-folders"]',
    title: '清爽极简嵌套文件夹与点击小面板',
    desc: '支持多级嵌套整理（如「日本 / 关西 / 京都」）。胶囊上只清爽显示文件夹名与数量；点击当前文件夹（或右侧 ▾）即可原地弹出操作小面板。',
    actionTip: '小面板内一站式提供：新建子文件夹、重命名、移动到其他文件夹（自动防环）、前后调序与安全删除（仅解组不删照片）。',
    preferredSide: 'bottom',
  },
  {
    id: 'media-grid',
    route: '/admin/media',
    selector: '[data-tour="media-grid"]',
    title: '批量移动照片与引用保护安全删图',
    desc: '点击照片左上角复选框可一次勾选多张，一键批量移到指定文件夹；点击「安全删除」时，数据库会先检查是否仍被手记或封面引用。',
    actionTip: '若照片仍在文章中使用，数据库会直接拒绝删除并保护原图完好。引导到此结束，祝你创作愉快！',
    preferredSide: 'top',
  },
];

interface HighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function computePopoverPosition(
  target: HighlightRect | null,
  preferredSide: SpotlightStep['preferredSide']
): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const popW = Math.min(376, vw - 24);
  const popH = 264;
  const gap = 16;

  if (!target) {
    return {
      left: Math.max(12, Math.round((vw - popW) / 2)),
      top: Math.max(12, Math.round((vh - popH) / 2)),
    };
  }

  const order: Array<'right' | 'left' | 'bottom' | 'top'> = [
    preferredSide ?? 'bottom',
    'bottom',
    'right',
    'left',
    'top',
  ];

  for (const side of order) {
    if (side === 'right' && target.left + target.width + gap + popW <= vw - 12) {
      return {
        left: Math.round(target.left + target.width + gap),
        top: Math.max(12, Math.min(vh - popH - 12, Math.round(target.top + 8))),
      };
    }
    if (side === 'left' && target.left - gap - popW >= 12) {
      return {
        left: Math.round(target.left - gap - popW),
        top: Math.max(12, Math.min(vh - popH - 12, Math.round(target.top + 8))),
      };
    }
    if (side === 'bottom' && target.top + target.height + gap + popH <= vh - 12) {
      return {
        left: Math.max(12, Math.min(vw - popW - 12, Math.round(target.left))),
        top: Math.round(target.top + target.height + gap),
      };
    }
    if (side === 'top' && target.top - gap - popH >= 12) {
      return {
        left: Math.max(12, Math.min(vw - popW - 12, Math.round(target.left))),
        top: Math.round(target.top - gap - popH),
      };
    }
  }

  // 窄屏或大目标兜底：固定贴底部居中，确保永不跑出视口
  return {
    left: Math.max(12, Math.round((vw - popW) / 2)),
    top: Math.max(12, vh - popH - 16),
  };
}

export interface AdminGuideTourProps {
  open: boolean;
  onClose: () => void;
}

/**
 * 手把手 Spotlight 聚光灯交互式后台引导
 * - 自动导航到每一步对应的真实后台页面，等待目标元素挂载并平滑滚入视口
 * - 在真实控件周围挖空聚光灯高亮，并将引导气泡紧贴停靠在旁边讲解
 * - 支持上一步 / 下一步 / 跳过 / 随时重播，严格不触发任何真实写入或删除操作
 */
export function AdminGuideTour({ open, onClose }: AdminGuideTourProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<HighlightRect | null>(null);

  const step = SPOTLIGHT_STEPS[stepIndex] ?? SPOTLIGHT_STEPS[0];

  const handleClose = useCallback(() => {
    setStepIndex(0);
    setTargetRect(null);
    onClose();
  }, [onClose]);

  // 键盘 Esc 随时退出引导
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose]);

  // 步骤切换时自动跳转至对应真实后台页面
  useEffect(() => {
    if (!open) return;
    if (location.pathname !== step.route) {
      setTargetRect(null);
      navigate(step.route);
    }
  }, [open, step.route, location.pathname, navigate]);

  // 等待目标 DOM 出现、滚入视口并持续跟踪边界矩形（支持页面加载、滚动与窗口缩放）
  useEffect(() => {
    if (!open) {
      setTargetRect(null);
      return;
    }

    let cancelled = false;
    let scrolledOnce = false;
    let pollCount = 0;

    const measure = () => {
      if (cancelled) return;
      const el = document.querySelector<HTMLElement>(step.selector);
      if (!el) {
        setTargetRect(null);
        return;
      }
      if (!scrolledOnce) {
        scrolledOnce = true;
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const pad = 8;
        // 限制聚光灯高度不超过视口 76%，确保大表单也能在屏内完整亮出并给气泡留位
        const clampedTop = Math.max(8, r.top - pad);
        const maxBottom = Math.min(window.innerHeight - 12, r.bottom + pad);
        const clampedHeight = Math.max(
          48,
          Math.min(maxBottom - clampedTop, Math.round(window.innerHeight * 0.76))
        );
        setTargetRect({
          left: Math.max(8, r.left - pad),
          top: clampedTop,
          width: Math.min(window.innerWidth - 16, r.width + pad * 2),
          height: clampedHeight,
        });
      }
    };

    const pollTimer = window.setInterval(() => {
      pollCount += 1;
      measure();
      if (pollCount > 24) {
        window.clearInterval(pollTimer);
      }
    }, 140);

    measure();
    window.addEventListener('resize', measure, { passive: true });
    window.addEventListener('scroll', measure, { passive: true, capture: true });

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, step.selector, location.pathname]);

  if (!open) {
    return null;
  }

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === SPOTLIGHT_STEPS.length - 1;
  const popoverPos = computePopoverPosition(targetRect, step.preferredSide);

  return (
    <div className={styles.root} data-testid="admin-guide-tour">
      {targetRect ? (
        <div
          className={styles.spotlightRing}
          style={{
            left: `${targetRect.left}px`,
            top: `${targetRect.top}px`,
            width: `${targetRect.width}px`,
            height: `${targetRect.height}px`,
          }}
          aria-hidden="true"
        />
      ) : (
        <div className={styles.fallbackDim} aria-hidden="true" />
      )}

      <div
        className={styles.popover}
        style={{
          left: `${popoverPos.left}px`,
          top: `${popoverPos.top}px`,
        }}
        role="dialog"
        aria-modal="false"
        aria-label={`后台手把手引导：${step.title}`}
      >
        <div className={styles.header}>
          <div>
            <div className={styles.stepBadge}>
              <span className={styles.stepDot} aria-hidden="true" />
              <span>
                手把手引导 · {stepIndex + 1} / {SPOTLIGHT_STEPS.length}
              </span>
            </div>
            <h2 className={styles.title}>{step.title}</h2>
          </div>
          <button
            type="button"
            className={styles.skipBtn}
            onClick={handleClose}
          >
            跳过引导
          </button>
        </div>

        <div className={styles.progressDots} aria-hidden="true">
          {SPOTLIGHT_STEPS.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`${styles.progressDot} ${
                idx <= stepIndex ? styles.progressDotDone : ''
              }`}
              onClick={() => setStepIndex(idx)}
              aria-label={`跳至第 ${idx + 1} 步`}
            />
          ))}
        </div>

        <p className={styles.desc}>{step.desc}</p>
        <div className={styles.tipBox}>{step.actionTip}</div>

        <div className={styles.footer}>
          <span className={styles.targetHint}>
            {targetRect ? '已高亮真实操作区' : '正在定位页面区域…'}
          </span>
          <div className={styles.btnGroup}>
            <button
              type="button"
              className={styles.btn}
              disabled={isFirst}
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            >
              上一步
            </button>
            {isLast ? (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleClose}
              >
                完成体验
              </button>
            ) : (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() =>
                  setStepIndex((i) =>
                    Math.min(SPOTLIGHT_STEPS.length - 1, i + 1)
                  )
                }
              >
                下一步 →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
