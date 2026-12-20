import type {
  LocationMapCard,
  PublicJournalSearchItem,
  TripWithStops,
} from '../../types/domain';

export interface ArchiveFilterParams {
  query?: string;
  tripId?: string | null;
  year?: string | null;
  specialOnly?: boolean;
  trips: readonly TripWithStops[];
  locations: readonly LocationMapCard[];
  journals: readonly PublicJournalSearchItem[];
}

export interface FilteredArchiveResult {
  trips: TripWithStops[];
  locations: LocationMapCard[];
  journals: PublicJournalSearchItem[];
  totalCount: number;
}

export interface JournalYearMonthGroup {
  key: string;
  year: string;
  month: string;
  label: string;
  journals: PublicJournalSearchItem[];
}

/** 将查询字符串拆分为小写非空分词 */
export function tokenizeSearchQuery(rawQuery: string | undefined): string[] {
  if (!rawQuery) {
    return [];
  }
  return rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function matchesAllTokens(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) {
    return true;
  }
  const lower = haystack.toLowerCase();
  return tokens.every((token) => lower.includes(token));
}

function extractYearFromDate(dateStr: string | null | undefined): string | null {
  if (!dateStr) {
    return null;
  }
  const match = /^(\d{4})/.exec(dateStr.trim());
  return match ? match[1] : null;
}

/** 从已发布手记中提取倒序唯一年份列表 */
export function extractArchiveYears(
  journals: readonly PublicJournalSearchItem[]
): string[] {
  const yearSet = new Set<string>();
  for (const journal of journals) {
    const year = extractYearFromDate(journal.travelDate);
    if (year) {
      yearSet.add(year);
    }
  }
  return Array.from(yearSet).sort((a, b) => b.localeCompare(a));
}

/**
 * 跨地点、旅程与手记的纯函数组合筛选引擎
 * 同时复用于 3D 地球主菜单搜索/时间探索 与 无 WebGL 静态档案目录
 */
export function filterArchiveData(
  params: ArchiveFilterParams
): FilteredArchiveResult {
  const tokens = tokenizeSearchQuery(params.query);
  const targetTripId = params.tripId ?? null;
  const targetYear = params.year ?? null;
  const specialOnly = Boolean(params.specialOnly);

  // 先按旅程、年份、特殊记忆与关键词过滤手记
  const journals = params.journals.filter((journal) => {
    if (targetTripId && journal.publicTripId !== targetTripId) {
      return false;
    }
    if (targetYear && extractYearFromDate(journal.travelDate) !== targetYear) {
      return false;
    }
    if (specialOnly && journal.nodeType !== 'special') {
      return false;
    }
    if (tokens.length === 0) {
      return true;
    }
    const locText = journal.locations
      .map((loc) => [loc.name, loc.country, loc.region ?? ''].join(' '))
      .join(' ');
    const haystack = [
      journal.title,
      journal.subtitle ?? '',
      journal.excerpt ?? '',
      journal.travelDate,
      journal.tripTitle ?? '',
      journal.displayAuthorLabel ?? '',
      journal.nodeType === 'special' ? 'special 特殊记忆 闪回' : '',
      locText,
    ].join(' ');
    return matchesAllTokens(haystack, tokens);
  });

  const matchedLocationIdsFromJournals = new Set<string>();
  for (const journal of journals) {
    for (const loc of journal.locations) {
      matchedLocationIdsFromJournals.add(loc.locationId);
    }
  }

  // 当存在年份或特殊记忆筛选时，地点严格收敛到包含匹配手记的地点
  const hasJournalFacetFilter = Boolean(targetYear || specialOnly);

  const locations = params.locations.filter((loc) => {
    if (targetTripId && !loc.tripIds.includes(targetTripId)) {
      return false;
    }
    if (hasJournalFacetFilter) {
      if (!matchedLocationIdsFromJournals.has(loc.id)) {
        return false;
      }
    }
    if (tokens.length === 0) {
      return true;
    }
    const haystack = [
      loc.name,
      loc.country,
      loc.region ?? '',
      loc.stampCode ?? '',
      loc.description ?? '',
      loc.hasSpecialJournal ? 'special 特殊记忆' : '',
    ].join(' ');
    return matchesAllTokens(haystack, tokens) || matchedLocationIdsFromJournals.has(loc.id);
  });

  const trips = params.trips.filter((trip) => {
    if (tokens.length === 0) {
      return true;
    }
    const stopNames = trip.stops.map((s) => s.locationName).join(' ');
    const haystack = [
      trip.title,
      trip.description ?? '',
      trip.startDate ?? '',
      trip.endDate ?? '',
      stopNames,
    ].join(' ');
    return matchesAllTokens(haystack, tokens);
  });

  return {
    trips,
    locations,
    journals,
    totalCount: locations.length + journals.length + (tokens.length > 0 ? trips.length : 0),
  };
}

/** 按 YYYY-MM 倒序分组手记，供时间线探索视图展示 */
export function groupJournalsByYearMonth(
  journals: readonly PublicJournalSearchItem[]
): JournalYearMonthGroup[] {
  const sorted = journals.slice().sort((a, b) => {
    if (a.travelDate !== b.travelDate) {
      return a.travelDate < b.travelDate ? 1 : -1;
    }
    const pubA = a.publishedAt ?? '';
    const pubB = b.publishedAt ?? '';
    if (pubA !== pubB) {
      if (!pubA) return 1;
      if (!pubB) return -1;
      return pubA < pubB ? 1 : -1;
    }
    return a.id.localeCompare(b.id);
  });

  const map = new Map<string, JournalYearMonthGroup>();
  for (const journal of sorted) {
    const match = /^(\d{4})-(\d{2})/.exec((journal.travelDate ?? '').trim());
    const year = match ? match[1] : '未注明';
    const month = match ? match[2] : '00';
    const key = `${year}-${month}`;
    const label = match ? `${year} 年 ${Number(month)} 月` : '未注明日期';

    let group = map.get(key);
    if (!group) {
      group = { key, year, month, label, journals: [] };
      map.set(key, group);
    }
    group.journals.push(journal);
  }

  return Array.from(map.values());
}
