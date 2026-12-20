import { useEffect, useId } from 'react';
import { Link } from 'react-router-dom';
import { GlassMenuButton } from '../../components/GlassMenuButton';
import { useAuthStore } from '../../stores/useAuthStore';
import type { LocationMapCard, TripWithStops } from '../../types/domain';
import type { MapActiveLayersSnapshot } from '../../types/snapshot';
import styles from './MainMenu.module.css';

interface MainMenuProps {
  open: boolean;
  isMobile: boolean;
  hiddenForSheet: boolean;
  trips: readonly TripWithStops[];
  locations: readonly LocationMapCard[];
  selectedTripId: string | null;
  isGlobe: boolean;
  isAutoRotateEnabled: boolean;
  reducedMotion: boolean;
  layers: MapActiveLayersSnapshot;
  onToggleOpen: () => void;
  onClose: () => void;
  onSelectTrip: (tripId: string | null) => void;
  onToggleGlobe: () => void;
  onToggleAutoRotate: () => void;
  onTogglePhotos: () => void;
  onToggleHybrid: () => void;
  onToggleRoute: () => void;
  onSelectLocation: (location: LocationMapCard) => void;
}

interface SwitchItemProps {
  title: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onToggle: () => void;
}

function MenuSwitchRow({
  title,
  hint,
  checked,
  disabled = false,
  ariaLabel,
  onToggle,
}: SwitchItemProps) {
  return (
    <div className={styles.switchRow}>
      <div>
        <div className={styles.switchTitle}>{title}</div>
        {hint ? <div className={styles.switchHint}>{hint}</div> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        className={`${styles.switchBtn} ${checked ? styles.switchOn : ''}`}
        onClick={onToggle}
      >
        <span className={styles.switchKnob} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * 深色半透明 Liquid Glass 悬浮主菜单
 * - 桌面端位于右上角（与左侧抽屉零遮挡）；移动端位于右下角并在 Bottom Sheet 展开时自动避让
 * - 按 V1.1.1 信息架构分 4 组组织阶段 0 核心能力，并为后续搜索/时间/管理入口预留扩展位
 */
export function MainMenu({
  open,
  isMobile,
  hiddenForSheet,
  trips,
  locations,
  selectedTripId,
  isGlobe,
  isAutoRotateEnabled,
  reducedMotion,
  layers,
  onToggleOpen,
  onClose,
  onSelectTrip,
  onToggleGlobe,
  onToggleAutoRotate,
  onTogglePhotos,
  onToggleHybrid,
  onToggleRoute,
  onSelectLocation,
}: MainMenuProps) {
  const panelId = useId();
  const isAdmin = useAuthStore((s) => s.isAdmin);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  const wrapClass = [
    styles.wrap,
    isMobile ? styles.mobile : styles.desktop,
    hiddenForSheet ? styles.hiddenForSheet : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelClass = [
    styles.panel,
    isMobile ? styles.panelMobile : styles.panelDesktop,
    open ? styles.panelOpen : styles.panelClosed,
  ].join(' ');

  const autoRotateHint = reducedMotion
    ? '已遵循系统减弱动态设置'
    : !isGlobe
      ? '2D 平面模式下停用'
      : '拖拽或操作后自动暂停';

  return (
    <div className={wrapClass}>
      <GlassMenuButton
        open={open}
        ariaControls={panelId}
        onClick={onToggleOpen}
      />

      <nav
        id={panelId}
        className={panelClass}
        aria-label="主导航菜单"
        aria-hidden={!open}
      >
        {/* 分组 1：旅程探索 */}
        <section className={styles.group}>
          <div className={styles.groupLabel}>旅程探索 · Trips</div>
          <div className={styles.chipRow}>
            <button
              type="button"
              className={`${styles.tripChip} ${
                selectedTripId === null ? styles.tripChipActive : ''
              }`}
              aria-pressed={selectedTripId === null}
              onClick={() => onSelectTrip(null)}
            >
              全球地球
            </button>
            {trips.map((trip) => {
              const active = selectedTripId === trip.id;
              return (
                <button
                  key={trip.id}
                  type="button"
                  className={`${styles.tripChip} ${
                    active ? styles.tripChipActive : ''
                  }`}
                  aria-pressed={active}
                  onClick={() => onSelectTrip(trip.id)}
                >
                  {trip.title}
                </button>
              );
            })}
          </div>
        </section>

        {/* 分组 2：地图显示 */}
        <section className={styles.group}>
          <div className={styles.groupLabel}>地图显示 · Display</div>
          <MenuSwitchRow
            title="3D 球体投影"
            hint={isGlobe ? '当前为 3D Globe 地球' : '当前为 2D Mercator 平面'}
            checked={isGlobe}
            ariaLabel="切换 3D 球体与 2D 平面投影"
            onToggle={onToggleGlobe}
          />
          <MenuSwitchRow
            title="地球慢速自转"
            hint={autoRotateHint}
            checked={isAutoRotateEnabled}
            disabled={reducedMotion || !isGlobe}
            ariaLabel="开关地球自转"
            onToggle={onToggleAutoRotate}
          />
          <MenuSwitchRow
            title="球面照片挂卡"
            hint={layers.showPhotos ? '显示相纸挂卡' : '当前为极简点模式'}
            checked={layers.showPhotos}
            ariaLabel="切换照片挂卡与极简点模式"
            onToggle={onTogglePhotos}
          />
        </section>

        {/* 分组 3：地图图层 */}
        <section className={styles.group}>
          <div className={styles.groupLabel}>地图图层 · Layers</div>
          <MenuSwitchRow
            title="路网与地名标注"
            hint="Z9 以上自动加载道路层"
            checked={layers.showHybrid}
            ariaLabel="开关路网与地名标注图层"
            onToggle={onToggleHybrid}
          />
          <MenuSwitchRow
            title="旅程轨迹虚线"
            hint="按站点顺序动态连线"
            checked={layers.showRoute}
            ariaLabel="开关旅程轨迹虚线"
            onToggle={onToggleRoute}
          />
        </section>

        {/* 分组 4：地点与手记索引 */}
        <section className={styles.group}>
          <div className={styles.groupLabel}>
            地点档案索引 · Locations ({locations.length})
          </div>
          <div className={styles.entryList}>
            {locations.map((loc) => (
              <button
                key={loc.id}
                type="button"
                className={styles.entryBtn}
                onClick={() => {
                  onClose();
                  onSelectLocation(loc);
                }}
              >
                <img
                  className={styles.entryThumb}
                  src={loc.resolvedThumbUrl}
                  alt={loc.name}
                  decoding="async"
                />
                <div className={styles.entryBody}>
                  <div className={styles.entryTitleRow}>
                    <span>{loc.name}</span>
                    <span className={styles.entryCount}>
                      {loc.publishedJournalCount} 篇
                    </span>
                  </div>
                  <div className={styles.entrySub}>
                    {[loc.country, loc.region].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span
                  className={`${styles.entryDot} ${
                    loc.hasSpecialJournal ? styles.entryDotSpecial : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </section>

        {/* 阶段 2：仅当服务端探测为管理员时展示后台入口（前端隐藏仅作体验引导） */}
        {isAdmin ? (
          <section className={styles.group}>
            <div className={styles.groupLabel}>管理后台 · Admin</div>
            <Link
              to="/admin"
              className={styles.tripChip}
              style={{ display: 'inline-flex', textDecoration: 'none' }}
              onClick={onClose}
            >
              进入管理后台 →
            </Link>
          </section>
        ) : (
          <section className={styles.group}>
            <p className={styles.futureNote}>
              搜索、时间线筛选与关于档案馆将按 V1.1.1 阶段规划陆续接入。
            </p>
          </section>
        )}
      </nav>
    </div>
  );
}
