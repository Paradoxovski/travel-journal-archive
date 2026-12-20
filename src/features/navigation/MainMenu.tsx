import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { GlassMenuButton } from '../../components/GlassMenuButton';
import { useAuthStore } from '../../stores/useAuthStore';
import type {
  LocationMapCard,
  PublicJournalSearchItem,
  PublicJournalSummary,
  TripWithStops,
} from '../../types/domain';
import type { MapActiveLayersSnapshot } from '../../types/snapshot';
import {
  extractArchiveYears,
  filterArchiveData,
  groupJournalsByYearMonth,
} from '../archive/archiveSearch';
import styles from './MainMenu.module.css';

type MenuTab = 'explore' | 'timeline' | 'layers' | 'about';

interface MainMenuProps {
  open: boolean;
  isMobile: boolean;
  hiddenForSheet: boolean;
  trips: readonly TripWithStops[];
  locations: readonly LocationMapCard[];
  allLocations: readonly LocationMapCard[];
  journals: readonly PublicJournalSearchItem[];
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
  onOpenJournal: (journal: PublicJournalSummary) => void;
  onReturnToCover: () => void;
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
 * 暗夜黑曜石 Liquid Glass 主菜单
 * - 常驻跨地点 / 旅程 / 手记实时搜索框
 * - 4 分段导航：探索 / 时间（按 travel_date）/ 图层 / 关于档案馆
 * - 桌面端右上角展开，移动端右下角展开且在 Bottom Sheet 展开时自动隐藏避让
 */
export function MainMenu({
  open,
  isMobile,
  hiddenForSheet,
  trips,
  locations,
  allLocations,
  journals,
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
  onOpenJournal,
  onReturnToCover,
}: MainMenuProps) {
  const panelId = useId();
  const isAdmin = useAuthStore((s) => s.isAdmin);

  const [activeTab, setActiveTab] = useState<MenuTab>('explore');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [specialOnly, setSpecialOnly] = useState(false);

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

  const years = useMemo(() => extractArchiveYears(journals), [journals]);
  const specialCount = useMemo(
    () => journals.filter((item) => item.nodeType === 'special').length,
    [journals]
  );

  const hasSearchQuery = searchQuery.trim().length > 0;

  // 搜索模式下跨全局检索；探索/时间模式遵循当前旅程与筛选项
  const filtered = useMemo(
    () =>
      filterArchiveData({
        query: searchQuery,
        tripId: hasSearchQuery ? null : selectedTripId,
        year: hasSearchQuery ? null : selectedYear,
        specialOnly,
        trips,
        locations: hasSearchQuery ? allLocations : locations,
        journals,
      }),
    [
      searchQuery,
      hasSearchQuery,
      selectedTripId,
      selectedYear,
      specialOnly,
      trips,
      allLocations,
      locations,
      journals,
    ]
  );

  const timelineGroups = useMemo(
    () => groupJournalsByYearMonth(filtered.journals),
    [filtered.journals]
  );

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

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedYear(null);
    setSpecialOnly(false);
  };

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
        <div className={styles.headerArea}>
          <div className={styles.searchWrap}>
            <span className={styles.searchIcon} aria-hidden="true">
              ⌕
            </span>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="搜索地点、旅程或手记…"
              aria-label="搜索地点、旅程或手记"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            {searchQuery ? (
              <button
                type="button"
                className={styles.searchClear}
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
              >
                ×
              </button>
            ) : null}
          </div>

          <div className={styles.tabBar} role="tablist" aria-label="菜单分区">
            {(
              [
                { id: 'explore', label: '探索' },
                { id: 'timeline', label: '时间' },
                { id: 'layers', label: '图层' },
                { id: 'about', label: '关于' },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id && !hasSearchQuery;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`${styles.tabBtn} ${
                    active ? styles.tabBtnActive : ''
                  }`}
                  onClick={() => {
                    if (hasSearchQuery) {
                      setSearchQuery('');
                    }
                    setActiveTab(tab.id);
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.scrollBody}>
          {hasSearchQuery ? (
            <div data-testid="menu-search-results">
              <div className={styles.searchSummary}>
                <span>
                  找到 {filtered.journals.length} 篇手记 ·{' '}
                  {filtered.locations.length} 处地点
                </span>
                <button
                  type="button"
                  className={styles.tripChip}
                  onClick={resetFilters}
                >
                  清空
                </button>
              </div>

              {filtered.totalCount === 0 ? (
                <div className={styles.emptyState}>
                  未找到与「{searchQuery.trim()}」匹配的档案。
                  <div>
                    <button
                      type="button"
                      className={styles.emptyResetBtn}
                      onClick={resetFilters}
                    >
                      清空搜索词
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {filtered.journals.length > 0 ? (
                    <section className={styles.group}>
                      <div className={styles.groupLabelRow}>
                        <span className={styles.groupLabel}>匹配手记</span>
                        <span className={styles.groupMeta}>
                          {filtered.journals.length} 篇
                        </span>
                      </div>
                      <div className={styles.entryList}>
                        {filtered.journals.map((journal) => (
                          <button
                            key={journal.id}
                            type="button"
                            className={styles.entryBtn}
                            onClick={() => {
                              onClose();
                              onOpenJournal(journal);
                            }}
                          >
                            <img
                              className={styles.entryThumb}
                              src={journal.coverThumbUrl}
                              alt={journal.title}
                              decoding="async"
                            />
                            <div className={styles.entryBody}>
                              <div className={styles.entryTitleRow}>
                                <span className={styles.entryTitleText}>
                                  {journal.title}
                                </span>
                              </div>
                              <div className={styles.journalMetaLine}>
                                <span>{journal.travelDate}</span>
                                {journal.locations[0] ? (
                                  <span>· {journal.locations[0].name}</span>
                                ) : null}
                                {journal.nodeType === 'special' ? (
                                  <span className={styles.specialTag}>
                                    · 特殊记忆
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <span
                              className={`${styles.entryDot} ${
                                journal.nodeType === 'special'
                                  ? styles.entryDotSpecial
                                  : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {filtered.locations.length > 0 ? (
                    <section className={styles.group}>
                      <div className={styles.groupLabelRow}>
                        <span className={styles.groupLabel}>匹配地点</span>
                        <span className={styles.groupMeta}>
                          {filtered.locations.length} 处
                        </span>
                      </div>
                      <div className={styles.entryList}>
                        {filtered.locations.map((loc) => (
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
                                <span className={styles.entryTitleText}>
                                  {loc.name}
                                </span>
                                <span className={styles.entryCount}>
                                  {loc.publishedJournalCount} 篇
                                </span>
                              </div>
                              <div className={styles.entrySub}>
                                {[loc.country, loc.region]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            </div>
                            <span
                              className={`${styles.entryDot} ${
                                loc.hasSpecialJournal
                                  ? styles.entryDotSpecial
                                  : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {filtered.trips.length > 0 ? (
                    <section className={styles.group}>
                      <div className={styles.groupLabelRow}>
                        <span className={styles.groupLabel}>匹配旅程</span>
                      </div>
                      <div className={styles.chipRow}>
                        {filtered.trips.map((trip) => (
                          <button
                            key={trip.id}
                            type="button"
                            className={styles.tripChip}
                            onClick={() => {
                              setSearchQuery('');
                              onSelectTrip(trip.id);
                            }}
                          >
                            {trip.title}
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </>
              )}
            </div>
          ) : activeTab === 'explore' ? (
            <>
              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>旅程筛选 · Trips</span>
                </div>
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
                  <button
                    type="button"
                    className={`${styles.tripChip} ${
                      specialOnly ? styles.specialChipActive : ''
                    }`}
                    aria-pressed={specialOnly}
                    onClick={() => setSpecialOnly((prev) => !prev)}
                  >
                    ★ 仅看特殊记忆
                  </button>
                </div>
              </section>

              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>
                    地点档案 · Locations
                  </span>
                  <span className={styles.groupMeta}>
                    {filtered.locations.length} 处
                  </span>
                </div>
                {filtered.locations.length === 0 ? (
                  <div className={styles.emptyState}>
                    当前筛选下暂无匹配地点。
                    {specialOnly ? (
                      <div>
                        <button
                          type="button"
                          className={styles.emptyResetBtn}
                          onClick={() => setSpecialOnly(false)}
                        >
                          查看全部地点
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className={styles.entryList}>
                    {filtered.locations.map((loc) => (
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
                            <span className={styles.entryTitleText}>
                              {loc.name}
                            </span>
                            <span className={styles.entryCount}>
                              {loc.publishedJournalCount} 篇
                            </span>
                          </div>
                          <div className={styles.entrySub}>
                            {[loc.country, loc.region]
                              .filter(Boolean)
                              .join(' · ')}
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
                )}
              </section>
            </>
          ) : activeTab === 'timeline' ? (
            <>
              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>年份探索 · Years</span>
                </div>
                <div className={styles.chipRow}>
                  <button
                    type="button"
                    className={`${styles.tripChip} ${
                      selectedYear === null ? styles.tripChipActive : ''
                    }`}
                    aria-pressed={selectedYear === null}
                    onClick={() => setSelectedYear(null)}
                  >
                    全部年份
                  </button>
                  {years.map((year) => {
                    const active = selectedYear === year;
                    return (
                      <button
                        key={year}
                        type="button"
                        className={`${styles.tripChip} ${
                          active ? styles.tripChipActive : ''
                        }`}
                        aria-pressed={active}
                        onClick={() => setSelectedYear(year)}
                      >
                        {year}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className={`${styles.tripChip} ${
                      specialOnly ? styles.specialChipActive : ''
                    }`}
                    aria-pressed={specialOnly}
                    onClick={() => setSpecialOnly((prev) => !prev)}
                  >
                    ★ 特殊记忆
                  </button>
                </div>
              </section>

              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>
                    时间档案 · Timeline
                  </span>
                  <span className={styles.groupMeta}>
                    {filtered.journals.length} 篇
                  </span>
                </div>
                {timelineGroups.length === 0 ? (
                  <div className={styles.emptyState}>
                    当前时间范围内暂无已发布手记。
                    <div>
                      <button
                        type="button"
                        className={styles.emptyResetBtn}
                        onClick={resetFilters}
                      >
                        重置筛选
                      </button>
                    </div>
                  </div>
                ) : (
                  timelineGroups.map((group) => (
                    <div key={group.key} className={styles.monthGroup}>
                      <div className={styles.monthLabel}>{group.label}</div>
                      <div className={styles.entryList}>
                        {group.journals.map((journal) => (
                          <button
                            key={journal.id}
                            type="button"
                            className={styles.entryBtn}
                            onClick={() => {
                              onClose();
                              onOpenJournal(journal);
                            }}
                          >
                            <img
                              className={styles.entryThumb}
                              src={journal.coverThumbUrl}
                              alt={journal.title}
                              decoding="async"
                            />
                            <div className={styles.entryBody}>
                              <div className={styles.entryTitleRow}>
                                <span className={styles.entryTitleText}>
                                  {journal.title}
                                </span>
                              </div>
                              <div className={styles.journalMetaLine}>
                                <span>{journal.travelDate}</span>
                                {journal.locations[0] ? (
                                  <span>· {journal.locations[0].name}</span>
                                ) : null}
                                {journal.nodeType === 'special' ? (
                                  <span className={styles.specialTag}>
                                    · 闪回
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <span
                              className={`${styles.entryDot} ${
                                journal.nodeType === 'special'
                                  ? styles.entryDotSpecial
                                  : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </section>
            </>
          ) : activeTab === 'layers' ? (
            <>
              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>地球显示 · Display</span>
                </div>
                <MenuSwitchRow
                  title="3D 球体投影"
                  hint={
                    isGlobe ? '当前为 3D Globe 地球' : '当前为 2D Mercator 平面'
                  }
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
                  hint={layers.showPhotos ? '纯白相纸挂卡' : '极简圆点模式'}
                  checked={layers.showPhotos}
                  ariaLabel="切换照片挂卡与极简点模式"
                  onToggle={onTogglePhotos}
                />
              </section>

              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>叠加图层 · Layers</span>
                </div>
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
            </>
          ) : (
            <>
              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>馆藏概览 · Archive</span>
                </div>
                <div className={styles.statsGrid}>
                  <div className={styles.statCard}>
                    <div className={styles.statValue}>{trips.length}</div>
                    <div className={styles.statLabel}>已发布旅程</div>
                  </div>
                  <div className={styles.statCard}>
                    <div className={styles.statValue}>
                      {allLocations.length}
                    </div>
                    <div className={styles.statLabel}>收录地点坐标</div>
                  </div>
                  <div className={styles.statCard}>
                    <div className={styles.statValue}>{journals.length}</div>
                    <div className={styles.statLabel}>旅行手记篇章</div>
                  </div>
                  <div className={styles.statCard}>
                    <div className={styles.statValue}>{specialCount}</div>
                    <div className={styles.statLabel}>特殊记忆闪回</div>
                  </div>
                </div>
                <p className={styles.aboutText}>
                  「旅行手账档案馆」以单实例 MapLibre 3D 卫星地球为空间索引，用画廊相纸挂卡承载每一处坐标，用柔和纸感阅读页保存每一段手记与影院级闪回记忆。
                </p>
              </section>

              <section className={styles.group}>
                <div className={styles.actionRow}>
                  <button
                    type="button"
                    className={styles.actionLinkBtn}
                    onClick={() => {
                      onClose();
                      onReturnToCover();
                    }}
                  >
                    <span>返回地球封面</span>
                    <span aria-hidden="true">↗</span>
                  </button>

                  {isAdmin ? (
                    <Link
                      to="/admin"
                      className={styles.actionLinkBtn}
                      onClick={onClose}
                    >
                      <span>进入管理后台</span>
                      <span aria-hidden="true">→</span>
                    </Link>
                  ) : null}
                </div>
              </section>
            </>
          )}
        </div>
      </nav>
    </div>
  );
}
