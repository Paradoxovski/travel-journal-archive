import type {
  AdminJournalWithLocations,
  AdminTripWithStops,
} from '../../lib/supabase/adminApi';
import type { LocationRow } from '../../lib/db/database.types';

export const UNLINKED_JOURNAL_REGION_KEY = '__unlinked__';
export const UNLINKED_JOURNAL_REGION_LABEL = '未关联地点';
const UNNAMED_COUNTRY_LABEL = '未填写国家/地区';

export interface JournalRegionGroup {
  key: string;
  label: string;
  journals: AdminJournalWithLocations[];
}

export interface LocationRegionGroup {
  key: string;
  label: string;
  locations: LocationRow[];
}

export interface TripYearGroup {
  key: string;
  label: string;
  year: number | null;
  trips: AdminTripWithStops[];
}

export const UNKNOWN_TRIP_YEAR_KEY = '__unknown_year__';
export const UNKNOWN_TRIP_YEAR_LABEL = '年份未定';

function normalizeLabelPart(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

function getLocationRegionGrouping(location: LocationRow): {
  key: string;
  label: string;
} {
  const country = normalizeLabelPart(location.country) || UNNAMED_COUNTRY_LABEL;
  const region = normalizeLabelPart(location.region);
  const label = region ? `${country} · ${region}` : country;
  return { key: `region:${label.toLocaleLowerCase('zh-Hans-CN')}`, label };
}

/**
 * 后台手记列表按“主地点所在国家 · 地区”分组。
 * - 主地点优先；主地点未加载/缺失时回退到首个有效关联地点，找不到地点归入未关联组。
 * - 国家或地区为空时使用明确兜底文案，避免产生空白组头。
 * - 组内保持调用方传入顺序（手记列表原为旅行日期倒序）；地区组按中文标签排序，未关联组置底。
 */
export function groupAdminJournalsByRegion(
  journals: readonly AdminJournalWithLocations[],
  locations: readonly LocationRow[]
): JournalRegionGroup[] {
  const locationsById = new Map(locations.map((location) => [location.id, location]));
  const groupsByKey = new Map<string, JournalRegionGroup>();

  for (const journal of journals) {
    const orderedLinks = [...journal.location_links].sort((a, b) => {
      if (a.is_primary !== b.is_primary) {
        return a.is_primary ? -1 : 1;
      }
      return a.sort_order - b.sort_order;
    });
    const locationLink = orderedLinks.find((link) => locationsById.has(link.location_id));
    const location = locationLink ? locationsById.get(locationLink.location_id) : undefined;

    let key: string;
    let label: string;
    if (!location) {
      key = UNLINKED_JOURNAL_REGION_KEY;
      label = UNLINKED_JOURNAL_REGION_LABEL;
    } else {
      const grouping = getLocationRegionGrouping(location);
      key = grouping.key;
      label = grouping.label;
    }

    const existing = groupsByKey.get(key);
    if (existing) {
      existing.journals.push(journal);
    } else {
      groupsByKey.set(key, { key, label, journals: [journal] });
    }
  }

  return Array.from(groupsByKey.values()).sort((a, b) => {
    if (a.key === UNLINKED_JOURNAL_REGION_KEY) {
      return b.key === UNLINKED_JOURNAL_REGION_KEY ? 0 : 1;
    }
    if (b.key === UNLINKED_JOURNAL_REGION_KEY) {
      return -1;
    }
    return a.label.localeCompare(b.label, 'zh-Hans-CN');
  });
}

/** 地点管理列表：按国家 · 地区分组，组内保持调用方传入顺序。 */
export function groupAdminLocationsByRegion(
  locations: readonly LocationRow[]
): LocationRegionGroup[] {
  const groupsByKey = new Map<string, LocationRegionGroup>();
  for (const location of locations) {
    const { key, label } = getLocationRegionGrouping(location);
    const existing = groupsByKey.get(key);
    if (existing) {
      existing.locations.push(location);
    } else {
      groupsByKey.set(key, { key, label, locations: [location] });
    }
  }
  return Array.from(groupsByKey.values()).sort((a, b) =>
    a.label.localeCompare(b.label, 'zh-Hans-CN')
  );
}

function getTripYear(trip: Pick<AdminTripWithStops, 'start_date' | 'end_date'>): number | null {
  for (const date of [trip.start_date, trip.end_date]) {
    if (!date) {
      continue;
    }
    const match = /^(\d{4})(?:-|$)/.exec(date.trim());
    if (!match) {
      continue;
    }
    const year = Number.parseInt(match[1], 10);
    if (Number.isInteger(year) && year >= 1000 && year <= 9999) {
      return year;
    }
  }
  return null;
}

/** 旅程管理列表：按日期字段自身的年份归组；新年份在前，年份缺失置底。 */
export function groupAdminTripsByYear(
  trips: readonly AdminTripWithStops[]
): TripYearGroup[] {
  const groupsByKey = new Map<string, TripYearGroup>();
  for (const trip of trips) {
    const year = getTripYear(trip);
    const key = year === null ? UNKNOWN_TRIP_YEAR_KEY : `year:${year}`;
    const label = year === null ? UNKNOWN_TRIP_YEAR_LABEL : `${year} 年`;
    const existing = groupsByKey.get(key);
    if (existing) {
      existing.trips.push(trip);
    } else {
      groupsByKey.set(key, { key, label, year, trips: [trip] });
    }
  }
  return Array.from(groupsByKey.values()).sort((a, b) => {
    if (a.year === null) {
      return b.year === null ? 0 : 1;
    }
    if (b.year === null) {
      return -1;
    }
    return b.year - a.year;
  });
}
