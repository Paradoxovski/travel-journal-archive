import { StampBadge } from '../../components/StampBadge';
import type {
  LocationMapCard,
  PublicJournalSummary,
  TripWithStops,
} from '../../types/domain';
import { LocationDrawer } from '../locations/LocationDrawer';
import styles from './ArchivalDirectory.module.css';

interface ArchivalDirectoryProps {
  trips: readonly TripWithStops[];
  locations: readonly LocationMapCard[];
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
 * 无 WebGL 环境降级档案目录（阶段 0 基础版）
 * - 严格不引入、不初始化任何 MapLibre / WebGL 资源
 * - 复用公开档案馆数据与双区暖纸 LocationDrawer，保障访客完整浏览地点与多篇手记
 */
export function ArchivalDirectory({
  trips,
  locations,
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
  const filteredLocations = selectedTripId
    ? locations.filter((loc) => loc.tripIds.includes(selectedTripId))
    : locations;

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
                '当前浏览器未启用 WebGL（MapLibre 2D 投影同样依赖 WebGL）。已自动切换为纸质静态档案目录，您仍可按旅程浏览全部地点档案与旅行手记。'}
            </p>
          </div>
          <StampBadge label="TRAVEL ARCHIVE" variant="stamp" />
        </header>

        <nav className={styles.filterRow} aria-label="按已发布旅程筛选">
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
        </nav>

        {filteredLocations.length === 0 ? (
          <div className={styles.empty}>
            {locations.length === 0
              ? '正在读取档案馆地点与手记目录…'
              : '当前旅程下暂无已发布地点档案。'}
          </div>
        ) : (
          <div className={styles.grid}>
            {filteredLocations.map((loc) => (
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
