import { useEffect, useId, useMemo, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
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

type MenuTab = 'explore' | 'timeline' | 'tools';

interface MainMenuProps {
  open: boolean;
  isMobile: boolean;
  drawerRef?: RefObject<HTMLElement | null>;
  panelId?: string;
  trips: readonly TripWithStops[];
  locations: readonly LocationMapCard[];
  allLocations: readonly LocationMapCard[];
  journals: readonly PublicJournalSearchItem[];
  selectedTripId: string | null;
  searchQuery: string;
  isGlobe: boolean;
  isAutoRotateEnabled: boolean;
  reducedMotion: boolean;
  layers: MapActiveLayersSnapshot;
  terrainAvailable: boolean;
  cloudsAvailable: boolean;
  currentZoom: number;
  onSearchQueryChange: (query: string) => void;
  onClose: () => void;
  onSelectTrip: (tripId: string | null) => void;
  onToggleGlobe: () => void;
  onToggleAutoRotate: () => void;
  onTogglePhotos: () => void;
  onToggleHybrid: () => void;
  onToggleRoute: () => void;
  onToggleClouds: () => void;
  onToggleTerrain: () => void;
  onResetGlobeView: () => void;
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
 * 左侧全高度（100dvh）深空烟灰 Liquid Glass 导航空间
 * - 顶部固定：档案馆标识、返回封面、关闭与全域搜索（地点/旅程/手记/年份）
 * - 中部探索：探索 / 时间 / 地图工具（含云层、DEM 地形、图例与当前中心视角复位）
 * - 底部固定：关于档案馆 + 面向所有人的登录/管理入口（权限严格由服务端 RLS 与白名单控制）
 */
export function MainMenu({
  open,
  isMobile,
  drawerRef,
  panelId: externalPanelId,
  trips,
  locations,
  allLocations,
  journals,
  selectedTripId,
  searchQuery,
  isGlobe,
  isAutoRotateEnabled,
  reducedMotion,
  layers,
  terrainAvailable,
  cloudsAvailable,
  currentZoom,
  onSearchQueryChange,
  onClose,
  onSelectTrip,
  onToggleGlobe,
  onToggleAutoRotate,
  onTogglePhotos,
  onToggleHybrid,
  onToggleRoute,
  onToggleClouds,
  onToggleTerrain,
  onResetGlobeView,
  onSelectLocation,
  onOpenJournal,
  onReturnToCover,
}: MainMenuProps) {
  const generatedId = useId();
  const panelId = externalPanelId ?? generatedId;
  const isAdmin = useAuthStore((s) => s.isAdmin);

  const [activeTab, setActiveTab] = useState<MenuTab>('explore');
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [specialOnly, setSpecialOnly] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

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
  const countries = useMemo(() => {
    const set = new Set<string>();
    for (const loc of allLocations) {
      if (loc.country.trim()) {
        set.add(loc.country.trim());
      }
    }
    return Array.from(set);
  }, [allLocations]);

  const specialCount = useMemo(
    () => journals.filter((item) => item.nodeType === 'special').length,
    [journals]
  );

  const hasSearchQuery = searchQuery.trim().length > 0;

  const filtered = useMemo(() => {
    const base = filterArchiveData({
      query: searchQuery,
      tripId: hasSearchQuery ? null : selectedTripId,
      year: hasSearchQuery ? null : selectedYear,
      specialOnly,
      trips,
      locations: hasSearchQuery ? allLocations : locations,
      journals,
    });
    if (!selectedCountry || hasSearchQuery) {
      return base;
    }
    const countryLocs = base.locations.filter((l) => l.country === selectedCountry);
    const countryLocIds = new Set(countryLocs.map((l) => l.id));
    const countryJournals = base.journals.filter((j) =>
      j.locations.some((l) => countryLocIds.has(l.locationId))
    );
    return {
      ...base,
      locations: countryLocs,
      journals: countryJournals,
      totalCount: countryLocs.length + countryJournals.length,
    };
  }, [
    searchQuery,
    hasSearchQuery,
    selectedTripId,
    selectedYear,
    selectedCountry,
    specialOnly,
    trips,
    allLocations,
    locations,
    journals,
  ]);

  const timelineGroups = useMemo(
    () => groupJournalsByYearMonth(filtered.journals),
    [filtered.journals]
  );

  const locationById = useMemo(() => {
    const map = new Map<string, LocationMapCard>();
    for (const loc of allLocations) {
      map.set(loc.id, loc);
    }
    return map;
  }, [allLocations]);

  const autoRotateHint = reducedMotion
    ? '已遵循系统减弱动态设置'
    : !isGlobe
      ? '2D 平面模式下停用'
      : '拖拽或点击后自动暂停';

  const resetFilters = () => {
    onSearchQueryChange('');
    setSelectedYear(null);
    setSelectedCountry(null);
    setSpecialOnly(false);
  };

  return (
    <>
      {open && isMobile ? (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="关闭左侧导航菜单"
          onClick={onClose}
        />
      ) : null}

      <nav
        ref={drawerRef}
        id={panelId}
        className={`${styles.drawer} ${open ? styles.drawerOpen : ''}`}
        aria-label="主导航菜单"
        aria-hidden={!open}
        data-testid="left-nav-drawer"
      >
        {/* 顶部固定区 */}
        <div className={styles.topFixed}>
          <div className={styles.topBar}>
            <div className={styles.brandCluster}>
              <span className={styles.brandDot} aria-hidden="true" />
              <span className={styles.brandTitle}>旅行手账档案馆</span>
            </div>
            <div className={styles.topActions}>
              <button
                type="button"
                className={styles.coverBtn}
                onClick={() => {
                  onClose();
                  onReturnToCover();
                }}
              >
                返回封面
              </button>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label="关闭左侧导航菜单"
                title="收起菜单 (Esc)"
                onClick={onClose}
              >
                ×
              </button>
            </div>
          </div>

          <div className={styles.searchWrap}>
            <span className={styles.searchIcon} aria-hidden="true">
              ⌕
            </span>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="搜索地点、国家、旅程、手记或年份…"
              aria-label="搜索地点、旅程或手记"
              value={searchQuery}
              onChange={(event) => onSearchQueryChange(event.target.value)}
            />
            {searchQuery ? (
              <button
                type="button"
                className={styles.searchClear}
                aria-label="清空搜索"
                onClick={() => onSearchQueryChange('')}
              >
                ×
              </button>
            ) : null}
          </div>

          <div className={styles.tabBar} role="tablist" aria-label="导航分区">
            {(
              [
                { id: 'explore', label: '探索' },
                { id: 'timeline', label: '时间' },
                { id: 'tools', label: '地图工具' },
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
                      onSearchQueryChange('');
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

        {/* 中部自适应滚动区 */}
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
                              if (isMobile) onClose();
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
                              if (isMobile) onClose();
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
                              onSearchQueryChange('');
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
                  <span className={styles.groupLabel}>旅程视角 · Trips</span>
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
                    全部足迹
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
                    ★ 特殊记忆 ({specialCount})
                  </button>
                </div>
              </section>

              {countries.length > 1 ? (
                <section className={styles.group}>
                  <div className={styles.groupLabelRow}>
                    <span className={styles.groupLabel}>地区筛选 · Regions</span>
                  </div>
                  <div className={styles.chipRow}>
                    <button
                      type="button"
                      className={`${styles.tripChip} ${
                        selectedCountry === null ? styles.tripChipActive : ''
                      }`}
                      onClick={() => setSelectedCountry(null)}
                    >
                      全部地区
                    </button>
                    {countries.map((country) => (
                      <button
                        key={country}
                        type="button"
                        className={`${styles.tripChip} ${
                          selectedCountry === country ? styles.tripChipActive : ''
                        }`}
                        onClick={() =>
                          setSelectedCountry(
                            selectedCountry === country ? null : country
                          )
                        }
                      >
                        {country}
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>地点档案 · Locations</span>
                  <span className={styles.groupMeta}>
                    {filtered.locations.length} 处
                  </span>
                </div>
                {filtered.locations.length === 0 ? (
                  <div className={styles.emptyState}>
                    当前筛选下暂无匹配地点。
                    {specialOnly || selectedCountry ? (
                      <div>
                        <button
                          type="button"
                          className={styles.emptyResetBtn}
                          onClick={resetFilters}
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
                          if (isMobile) onClose();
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
                  <span className={styles.groupLabel}>时间档案 · Timeline</span>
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
                        {group.journals.map((journal) => {
                          const primaryLoc = journal.locations[0]
                            ? locationById.get(journal.locations[0].locationId)
                            : undefined;
                          return (
                            <div key={journal.id} className={styles.entryRowWrap}>
                              <button
                                type="button"
                                className={styles.entryBtn}
                                onClick={() => {
                                  if (isMobile) onClose();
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
                              {primaryLoc ? (
                                <button
                                  type="button"
                                  className={styles.locateMiniBtn}
                                  title={`在地球上定位「${primaryLoc.name}」`}
                                  aria-label={`定位到${primaryLoc.name}`}
                                  onClick={() => {
                                    if (isMobile) onClose();
                                    onSelectLocation(primaryLoc);
                                  }}
                                >
                                  ◎
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </section>
            </>
          ) : (
            <>
              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>地球与空间 · Globe</span>
                  <span className={styles.groupMeta}>
                    Z{currentZoom.toFixed(1)}
                  </span>
                </div>
                <div className={styles.controlCard}>
                  <MenuSwitchRow
                    title="3D 球体投影"
                    hint={
                      isGlobe
                        ? '当前为 3D Globe 立体地球'
                        : '当前为 2D Mercator 平面'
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
                    title="程序化球面云层"
                    hint={
                      cloudsAvailable
                        ? '远景柔雾云带 · 近景自动淡出'
                        : '当前环境不可用'
                    }
                    checked={layers.showClouds !== false && cloudsAvailable}
                    disabled={!cloudsAvailable}
                    ariaLabel="开关程序化球面云层"
                    onToggle={onToggleClouds}
                  />
                  <MenuSwitchRow
                    title="3D 地形与山体阴影"
                    hint={
                      terrainAvailable
                        ? 'Z4.2 以上自动浮现山脉起伏'
                        : '正在探测公开 DEM 或已自动降级'
                    }
                    checked={layers.showTerrain !== false && terrainAvailable}
                    disabled={!terrainAvailable}
                    ariaLabel="开关 3D 地形与山体阴影"
                    onToggle={onToggleTerrain}
                  />
                </div>
              </section>

              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>标注与轨迹 · Layers</span>
                </div>
                <div className={styles.controlCard}>
                  <MenuSwitchRow
                    title="球面照片挂卡"
                    hint={layers.showPhotos ? '纯白画廊相纸卡' : '极简圆点模式'}
                    checked={layers.showPhotos}
                    ariaLabel="切换照片挂卡与极简点模式"
                    onToggle={onTogglePhotos}
                  />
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
                </div>
              </section>

              <section className={styles.group}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>地图图例 · Legend</span>
                </div>
                <div className={styles.legendCard}>
                  <div className={styles.legendRow}>
                    <span className={styles.legendDotSpecial} aria-hidden="true" />
                    <span>含特殊记忆闪回的地点坐标</span>
                  </div>
                  <div className={styles.legendRow}>
                    <span className={styles.legendDotNormal} aria-hidden="true" />
                    <span>常规旅行地点相纸挂卡（近景自动展开）</span>
                  </div>
                  <div className={styles.legendRow}>
                    <span className={styles.legendDash} aria-hidden="true" />
                    <span>已发布旅程途经站点连线</span>
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.resetViewBtn}
                  onClick={onResetGlobeView}
                >
                  以当前位置拉远至全球视角（Z2.55）
                </button>
              </section>
            </>
          )}
        </div>

        {/* 底部固定锚点区：关于档案馆 + 面向所有人的登录/管理入口 */}
        <div className={styles.bottomFixed}>
          {aboutOpen ? (
            <div className={styles.aboutPanel} data-testid="menu-about-panel">
              <div className={styles.aboutHeader}>
                <span>关于旅行手账档案馆</span>
                <button
                  type="button"
                  className={styles.searchClear}
                  style={{ position: 'static' }}
                  aria-label="收起关于"
                  onClick={() => setAboutOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className={styles.statsGrid}>
                <div className={styles.statItem}>
                  <div className={styles.statValue}>{trips.length}</div>
                  <div className={styles.statLabel}>旅程</div>
                </div>
                <div className={styles.statItem}>
                  <div className={styles.statValue}>{allLocations.length}</div>
                  <div className={styles.statLabel}>地点</div>
                </div>
                <div className={styles.statItem}>
                  <div className={styles.statValue}>{journals.length}</div>
                  <div className={styles.statLabel}>手记</div>
                </div>
                <div className={styles.statItem}>
                  <div className={styles.statValue}>{specialCount}</div>
                  <div className={styles.statLabel}>闪回</div>
                </div>
              </div>
              <p className={styles.aboutText}>
                以单实例 3D 卫星地球与动态星空为空间索引，左侧深空液态玻璃承载探索控制，右侧画廊纸面承载地点与手记档案。
              </p>
            </div>
          ) : null}

          <div className={styles.footerActions}>
            <button
              type="button"
              className={`${styles.footerBtn} ${
                aboutOpen ? styles.footerBtnActive : ''
              }`}
              aria-expanded={aboutOpen}
              onClick={() => setAboutOpen((prev) => !prev)}
            >
              关于档案馆
            </button>

            {isAdmin ? (
              <Link
                to="/admin"
                className={`${styles.footerLink} ${styles.footerLinkAdmin}`}
                onClick={onClose}
                data-testid="menu-admin-entry"
              >
                进入管理后台 →
              </Link>
            ) : (
              <Link
                to="/admin/login"
                className={styles.footerLink}
                onClick={onClose}
                data-testid="menu-login-entry"
              >
                登录 / 管理入口
              </Link>
            )}
          </div>
        </div>
      </nav>
    </>
  );
}
