import { useMemo, useState } from 'react';
import { StampBadge } from '../../components/StampBadge';
import type {
  LocationMapCard,
  PublicJournalSearchItem,
  PublicJournalSummary,
  TripWithStops,
} from '../../types/domain';
import { LocationDrawer } from '../locations/LocationDrawer';
import {
  extractArchiveYears,
  filterArchiveData,
  groupJournalsByYearMonth,
} from './archiveSearch';
import styles from './ArchivalDirectory.module.css';

interface ArchivalDirectoryProps {
  trips: readonly TripWithStops[];
  locations: readonly LocationMapCard[];
  journals: readonly PublicJournalSearchItem[];
  selectedTripId: string | null;
  selectedLocation: LocationMapCard | null;
  drawerOpen: boolean;
  isMobile: boolean;
  reasonMessage?: string;
  onSelectTrip: (tripId: string | null) => void;
  onSelectLocation: (location: LocationMapCard) => void;
  onCloseDrawer: () => void;
  onOpenJournal: (journal: PublicJournalSummary) => void;
}

/**
 * 无 WebGL 环境降级档案目录（Phase 4：复用同一套检索、年份时间线与特殊记忆筛选）
 * - 严格不引入、不初始化任何 MapLibre / WebGL 资源
 * - 支持「地点卡片」与「时间线手记」双视图切换
 */
export function ArchivalDirectory({
  trips,
  locations,
  journals,
  selectedTripId,
  selectedLocation,
  drawerOpen,
  isMobile,
  reasonMessage,
  onSelectTrip,
  onSelectLocation,
  onCloseDrawer,
  onOpenJournal,
}: ArchivalDirectoryProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [specialOnly, setSpecialOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'locations' | 'timeline'>('locations');

  const years = useMemo(() => extractArchiveYears(journals), [journals]);

  const filtered = useMemo(
    () =>
      filterArchiveData({
        query: searchQuery,
        tripId: selectedTripId,
        year: selectedYear,
        specialOnly,
        trips,
        locations,
        journals,
      }),
    [searchQuery, selectedTripId, selectedYear, specialOnly, trips, locations, journals]
  );

  const timelineGroups = useMemo(
    () => groupJournalsByYearMonth(filtered.journals),
    [filtered.journals]
  );

  const hasFilters = Boolean(
    searchQuery.trim() || selectedTripId || selectedYear || specialOnly
  );

  const resetAllFilters = () => {
    setSearchQuery('');
    setSelectedYear(null);
    setSpecialOnly(false);
    onSelectTrip(null);
  };

  return (
    <main className={styles.page} aria-label="旅行手账档案馆静态档案目录">
      <div className={styles.container}>
        <header className={styles.header}>
          <div>
            <div className={styles.titleRow}>
              <h1 className={styles.title}>旅行手账档案馆 · 档案目录</h1>
              <StampBadge label="无 WebGL 降级视图" variant="normal" />
            </div>
            <p className={styles.subtitle}>
              {reasonMessage ??
                '当前浏览器未启用 WebGL（MapLibre 2D 投影同样依赖 WebGL）。已自动切换为纸质静态档案目录，您仍可完整搜索、按时间筛选并阅读全部手记。'}
            </p>
          </div>
          <StampBadge label="TRAVEL ARCHIVE" variant="stamp" />
        </header>

        <div className={styles.controlsBar}>
          <div className={styles.searchWrap}>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="搜索地点、国家、旅程或手记…"
              aria-label="搜索档案目录"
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

          <div className={styles.viewSwitch} role="tablist" aria-label="目录视图">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'locations'}
              className={`${styles.viewBtn} ${
                viewMode === 'locations' ? styles.viewBtnActive : ''
              }`}
              onClick={() => setViewMode('locations')}
            >
              地点档案 ({filtered.locations.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'timeline'}
              className={`${styles.viewBtn} ${
                viewMode === 'timeline' ? styles.viewBtnActive : ''
              }`}
              onClick={() => setViewMode('timeline')}
            >
              时间手记 ({filtered.journals.length})
            </button>
          </div>
        </div>

        <nav className={styles.filterRow} aria-label="按旅程、年份与特殊记忆筛选">
          <button
            type="button"
            className={`${styles.filterBtn} ${
              selectedTripId === null ? styles.filterBtnActive : ''
            }`}
            aria-pressed={selectedTripId === null}
            onClick={() => onSelectTrip(null)}
          >
            全部旅程 ({locations.length})
          </button>
          {trips.map((trip) => {
            const active = selectedTripId === trip.id;
            return (
              <button
                key={trip.id}
                type="button"
                className={`${styles.filterBtn} ${
                  active ? styles.filterBtnActive : ''
                }`}
                aria-pressed={active}
                onClick={() => onSelectTrip(trip.id)}
              >
                {trip.title}
              </button>
            );
          })}
          {years.map((year) => {
            const active = selectedYear === year;
            return (
              <button
                key={year}
                type="button"
                className={`${styles.filterBtn} ${
                  active ? styles.filterBtnActive : ''
                }`}
                aria-pressed={active}
                onClick={() => setSelectedYear(active ? null : year)}
              >
                {year} 年
              </button>
            );
          })}
          <button
            type="button"
            className={`${styles.filterBtn} ${
              specialOnly ? styles.specialBtnActive : ''
            }`}
            aria-pressed={specialOnly}
            onClick={() => setSpecialOnly((prev) => !prev)}
          >
            ★ 仅看特殊记忆
          </button>
        </nav>

        {viewMode === 'locations' ? (
          filtered.locations.length === 0 ? (
            <div className={styles.empty}>
              {locations.length === 0
                ? '正在读取档案馆地点与手记目录…'
                : '当前筛选条件下未找到匹配地点档案。'}
              {hasFilters ? (
                <div>
                  <button
                    type="button"
                    className={styles.resetBtn}
                    onClick={resetAllFilters}
                  >
                    重置全部筛选
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className={styles.grid}>
              {filtered.locations.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  className={`${styles.card} ${
                    loc.hasSpecialJournal ? styles.cardSpecial : ''
                  }`}
                  onClick={() => onSelectLocation(loc)}
                >
                  <div className={styles.coverWrap}>
                    <img
                      className={styles.coverImg}
                      src={loc.resolvedThumbUrl}
                      alt={`${loc.name}代表照片`}
                      decoding="async"
                    />
                    <div className={styles.badgesTop}>
                      <span className={styles.countPill}>
                        {loc.publishedJournalCount} 篇
                      </span>
                      {loc.hasSpecialJournal ? (
                        <span className={styles.specialPill}>★ 特殊记忆</span>
                      ) : null}
                    </div>
                  </div>
                  <div className={styles.cardBody}>
                    <div className={styles.metaRow}>
                      <span>
                        {[loc.country, loc.region].filter(Boolean).join(' · ')}
                      </span>
                      {loc.stampCode ? <span>{loc.stampCode}</span> : null}
                    </div>
                    <h2 className={styles.cardTitle}>{loc.name}</h2>
                    {loc.description ? (
                      <p className={styles.cardDesc}>{loc.description}</p>
                    ) : null}
                    <span className={styles.cardAction}>打开地点档案 →</span>
                  </div>
                </button>
              ))}
            </div>
          )
        ) : timelineGroups.length === 0 ? (
          <div className={styles.empty}>
            {journals.length === 0
              ? '暂无已发布手记。'
              : '当前筛选条件下未找到匹配手记。'}
            {hasFilters ? (
              <div>
                <button
                  type="button"
                  className={styles.resetBtn}
                  onClick={resetAllFilters}
                >
                  重置全部筛选
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className={styles.timelineWrap}>
            {timelineGroups.map((group) => (
              <section key={group.key}>
                <h2 className={styles.monthTitle}>{group.label}</h2>
                <div className={styles.journalList}>
                  {group.journals.map((journal) => (
                    <button
                      key={journal.id}
                      type="button"
                      className={styles.journalCard}
                      onClick={() => onOpenJournal(journal)}
                    >
                      <img
                        className={styles.journalThumb}
                        src={journal.coverThumbUrl}
                        alt={journal.title}
                        decoding="async"
                      />
                      <div className={styles.journalBody}>
                        <div className={styles.journalMeta}>
                          <span>{journal.travelDate}</span>
                          {journal.locations[0] ? (
                            <span>· {journal.locations[0].name}</span>
                          ) : null}
                          {journal.nodeType === 'special' ? (
                            <span>· ★ 特殊记忆</span>
                          ) : null}
                        </div>
                        <h3 className={styles.journalTitle}>{journal.title}</h3>
                        {journal.excerpt ? (
                          <p className={styles.journalExcerpt}>
                            {journal.excerpt}
                          </p>
                        ) : null}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {drawerOpen && selectedLocation ? (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="关闭地点档案遮罩"
          onClick={onCloseDrawer}
        />
      ) : null}

      <LocationDrawer
        open={drawerOpen}
        location={selectedLocation}
        isMobile={isMobile}
        fixed
        onClose={onCloseDrawer}
        onOpenJournal={onOpenJournal}
      />
    </main>
  );
}
