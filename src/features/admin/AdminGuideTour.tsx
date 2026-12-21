import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import styles from './admin.module.css';

interface TourStep {
  title: string;
  route: string;
  routeLabel: string;
  summary: string;
  highlights: string[];
}

const ADMIN_TOUR_STEPS: readonly TourStep[] = [
  {
    title: '1. 后台概览与权限边界',
    route: '/admin',
    routeLabel: '前往概览',
    summary:
      '概览页集中展示旅程、地点、媒体、草稿与待确认授权手记的实时统计。所有写操作均由 PostgreSQL RLS 与管理员白名单强制保护。',
    highlights: [
      '非白名单账号即使打开登录页也会被服务端拦截并自动退出',
      '草稿手记与 pending 授权状态绝不会暴露在公开地图或搜索中',
    ],
  },
  {
    title: '2. 旅程与途经站点排序',
    route: '/admin/trips',
    routeLabel: '前往旅程管理',
    summary:
      '创建旅程并按先后顺序添加途经站点，调整站点顺序后保存会走单事务重排 RPC，前台 3D 地球会自动连接虚线轨迹。',
    highlights: [
      '只有已发布旅程会在公开地球渲染轨迹',
      '途经站点即便暂无已发布手记，路线仍会完整经过但不会弹出空挂卡',
    ],
  },
  {
    title: '3. 地点中文搜索与地图点选',
    route: '/admin/locations',
    routeLabel: '前往地点管理',
    summary:
      '无需手动去外部查坐标！在「地点管理」顶部直接输入中文地名（如「京都清水寺」「成都」），选中候选即可自动填充国家、地区与 WGS-84 经纬度。',
    highlights: [
      '支持在嵌入式选点地图上直接点击或拖拽红色坐标针精确微调',
      '若外部地理编码临时不可用，仍可随时地图点选或手动输入数字坐标',
    ],
  },
  {
    title: '4. 手记 4 类块编辑器与实时预览',
    route: '/admin/journals',
    routeLabel: '前往手记管理',
    summary:
      '点开手记编辑页即可自由组合小标题、正文段落、单图与双图并排 4 类正文块，右侧实时预览与公开阅读页共用同一套 BlockRenderer。',
    highlights: [
      '同一地点可关联多篇手记，一篇手记也可关联多个地点并指定主地点',
      '设为 special 手记并配置闪回素材后，前台将自动播放影院级回忆闪回',
    ],
  },
  {
    title: '5. 草稿崩溃恢复与版本冲突保护',
    route: '/admin/journals',
    routeLabel: '了解编辑保护',
    summary:
      '编辑手记时系统会自动将未保存草稿写入浏览器 IndexedDB，并在刷新或切出页面前紧急落盘；重新进入若存在未保存改动会弹出恢复提示条。',
    highlights: [
      '可自由选择「恢复本地草稿」或「丢弃」',
      '保存时如云端版本已被他人更新，会自动提示冲突避免静默覆盖',
    ],
  },
  {
    title: '6. 媒体批量上传与文件夹分组',
    route: '/admin/media',
    routeLabel: '前往媒体库',
    summary:
      '支持一次多选或拖拽多张图片并发上传，浏览器自动校正朝向、剥离 EXIF/GPS 并生成双规格 WebP；同时可创建文件夹对照片分类整理。',
    highlights: [
      '单张上传失败可单独重试，不影响队列里其余照片',
      '删除文件夹仅将其中照片移回「未分组」，绝不会删除照片或 Storage 文件',
    ],
  },
  {
    title: '7. 引用保护安全删图机制',
    route: '/admin/media',
    routeLabel: '查看安全删图',
    summary:
      '删除照片前会先在 IndexedDB 记账，再由数据库受控 RPC 原子检查封面、正文块与闪回引用；仍被引用时会直接拒绝删除并保护原图完好。',
    highlights: [
      '本引导仅作演示说明，不会触发任何真实修改、发布或删除操作',
      '您可随时点击左侧栏「使用引导」重新观看',
    ],
  },
];

export interface AdminGuideTourProps {
  open: boolean;
  onClose: () => void;
}

/**
 * 可重复触发、可随时跳过的管理后台交互式功能引导
 * 严格纯只读提示，绝不触发任何写库、发布或删除行为
 */
export function AdminGuideTour({ open, onClose }: AdminGuideTourProps) {
  const navigate = useNavigate();
  const [stepIndex, setStepIndex] = useState(0);

  if (!open) {
    return null;
  }

  const step = ADMIN_TOUR_STEPS[stepIndex] ?? ADMIN_TOUR_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === ADMIN_TOUR_STEPS.length - 1;

  const handleClose = () => {
    setStepIndex(0);
    onClose();
  };

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        className={styles.modalCard}
        style={{ maxWidth: 560 }}
        role="dialog"
        aria-modal="true"
        aria-label="管理后台功能引导"
        data-testid="admin-guide-tour"
      >
        <div className={styles.pageHeader} style={{ marginBottom: 4 }}>
          <div>
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.12em',
                color: 'var(--rust)',
                textTransform: 'uppercase',
              }}
            >
              管理后台交互引导 · {stepIndex + 1} / {ADMIN_TOUR_STEPS.length}
            </div>
            <h2 className={styles.panelTitle} style={{ margin: '4px 0 0' }}>
              {step.title}
            </h2>
          </div>
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.btnSmall}`}
            onClick={handleClose}
          >
            跳过引导
          </button>
        </div>

        {/* 步骤进度条 */}
        <div
          style={{
            display: 'flex',
            gap: 4,
            marginBottom: 8,
          }}
          aria-hidden="true"
        >
          {ADMIN_TOUR_STEPS.map((item, idx) => (
            <button
              key={item.title}
              type="button"
              onClick={() => setStepIndex(idx)}
              style={{
                flex: 1,
                height: 5,
                border: 'none',
                borderRadius: 999,
                cursor: 'pointer',
                background: idx <= stepIndex ? 'var(--rust)' : '#e2d7c5',
                padding: 0,
              }}
              aria-label={`跳至第 ${idx + 1} 步`}
            />
          ))}
        </div>

        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.7, color: '#3b3229' }}>
          {step.summary}
        </p>

        <ul
          style={{
            margin: '4px 0 8px',
            paddingLeft: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 12.5,
            lineHeight: 1.6,
            color: '#5c5146',
          }}
        >
          {step.highlights.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            paddingTop: 10,
            borderTop: '1px solid var(--paper-border)',
          }}
        >
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSmall}`}
            onClick={() => {
              navigate(step.route);
            }}
          >
            {step.routeLabel} ↗
          </button>

          <div className={styles.btnRow}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSmall}`}
              disabled={isFirst}
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            >
              上一步
            </button>
            {isLast ? (
              <button
                type="button"
                className={`${styles.btnPrimary} ${styles.btnSmall}`}
                onClick={handleClose}
              >
                完成引导
              </button>
            ) : (
              <button
                type="button"
                className={`${styles.btnPrimary} ${styles.btnSmall}`}
                onClick={() =>
                  setStepIndex((i) =>
                    Math.min(ADMIN_TOUR_STEPS.length - 1, i + 1)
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
