import type {
  FlashbackConfig,
  FlashbackMediaItem,
  FlashbackPreset,
  JournalBlock,
} from '../../types/blocks';
import type {
  LocationMapCard,
  PublicJournalDetail,
  PublicJournalLocationLink,
  PublicJournalSearchItem,
  PublicJournalSearchLocation,
  PublicJournalSummary,
  TripStopPoint,
  TripWithStops,
} from '../../types/domain';
import type {
  Json,
  LocationMapCardViewRow,
  MediaRow,
  PublicJournalViewRow,
} from '../db/database.types';
import { FALLBACK_COVER_URL, resolveMediaUrl } from '../storage/mediaStorage';
import {
  getMediaBucketName,
  getSupabaseClient,
  type TypedSupabaseClient,
} from '../supabase/client';
import type { PublicArchiveRepository } from './publicArchiveRepository';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: Json | null | undefined): value is Record<string, Json | undefined> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

function normalizeFlashbackPreset(value: unknown): FlashbackPreset | undefined {
  if (value === 'slow' || value === 'cinema' || value === 'fast') {
    return value;
  }
  return undefined;
}

function formatSupabaseError(context: string, error: { message?: string; code?: string }): Error {
  const codeText = error.code ? ` [${error.code}]` : '';
  return new Error(`${context}失败${codeText}：${error.message || '未知数据库错误'}`);
}

interface MediaLookupEntry {
  storageUrl: string;
  thumbUrl: string;
}

interface SupabaseTripStopJoinRow {
  id: string;
  trip_id: string;
  location_id: string;
  stop_order: number;
  locations: {
    name: string;
    lng: number;
    lat: number;
  } | null;
}

interface SupabaseJournalLocationJoinRow {
  location_id: string;
  is_primary: boolean;
  sort_order: number;
  locations: {
    slug: string;
    name: string;
    country: string;
    stamp_code: string | null;
  } | null;
}

interface SupabaseJournalByLocationJoinRow {
  journal_id: string;
  location_id: string;
}

interface SupabaseJournalSearchLocationJoinRow {
  journal_id: string;
  location_id: string;
  is_primary: boolean;
  sort_order: number;
  locations: {
    name: string;
    country: string;
    region: string | null;
  } | null;
}

interface SupabaseTripTitleRow {
  id: string;
  title: string;
}

interface SupabaseTripIdLookupRow {
  id: string;
  public_trip_id: string | null;
}

export interface SupabaseArchiveRepositoryOptions {
  /** 可选注入自定义 Supabase 客户端（便于单元测试注入桩客户端） */
  clientProvider?: () => TypedSupabaseClient;
  /** 可选指定媒体 Bucket 名 */
  mediaBucket?: string;
}

/**
 * 基于 Supabase PostgreSQL 公开视图与 RLS 的只读档案仓库实现
 * - 严格通过 public.location_map_cards / public.public_journals / public.trips / public.journal_blocks 读取
 * - 所有相对媒体路径统一通过 resolveMediaUrl() 转换为公开 URL 并提供缺失回退
 */
export class SupabaseArchiveRepository implements PublicArchiveRepository {
  private readonly getClient: () => TypedSupabaseClient;
  private readonly bucketOverride?: string;

  constructor(options: SupabaseArchiveRepositoryOptions = {}) {
    this.getClient = options.clientProvider ?? getSupabaseClient;
    this.bucketOverride = options.mediaBucket;
  }

  private resolvePath(relativePath: string | null | undefined, client: TypedSupabaseClient): string {
    const bucket = this.bucketOverride ?? getMediaBucketName();
    return resolveMediaUrl(relativePath, {
      bucket,
      getPublicUrl: (safePath, targetBucket) =>
        client.storage.from(targetBucket).getPublicUrl(safePath).data.publicUrl,
    });
  }

  private async loadMediaMap(
    client: TypedSupabaseClient,
    mediaIds: Iterable<string>
  ): Promise<Map<string, MediaLookupEntry>> {
    const uniqueIds = Array.from(new Set(Array.from(mediaIds).filter((id) => isValidUuid(id))));
    const result = new Map<string, MediaLookupEntry>();
    if (uniqueIds.length === 0) {
      return result;
    }

    const { data, error } = await client
      .from('media')
      .select('id, storage_path, thumb_path')
      .in('id', uniqueIds);

    if (error) {
      // 媒体元信息读取失败不阻断正文文字展示，调用方会安全回退默认占位图
      console.warn('读取媒体元信息失败，已降级使用默认占位图:', error.message);
      return result;
    }

    for (const row of (data ?? []) as Pick<MediaRow, 'id' | 'storage_path' | 'thumb_path'>[]) {
      result.set(row.id, {
        storageUrl: this.resolvePath(row.storage_path, client),
        thumbUrl: this.resolvePath(row.thumb_path, client),
      });
    }

    return result;
  }

  private collectMediaIdsFromBlockPayload(blockType: string, payload: Json, target: Set<string>): void {
    if (!isRecord(payload)) {
      return;
    }
    if (blockType === 'image' && isValidUuid(payload.media_id)) {
      target.add(payload.media_id);
      return;
    }
    if (blockType === 'dual_image' && Array.isArray(payload.items)) {
      for (const item of payload.items) {
        if (isRecord(item) && isValidUuid(item.media_id)) {
          target.add(item.media_id);
        }
      }
    }
  }

  private collectMediaIdsFromFlashback(flashbackConfig: Json, target: Set<string>): void {
    if (!isRecord(flashbackConfig) || !Array.isArray(flashbackConfig.items)) {
      return;
    }
    for (const item of flashbackConfig.items) {
      if (isRecord(item) && isValidUuid(item.media_id)) {
        target.add(item.media_id);
      }
    }
  }

  private mapFlashbackConfig(
    raw: Json,
    mediaMap: Map<string, MediaLookupEntry>
  ): FlashbackConfig {
    if (!isRecord(raw)) {
      return {};
    }
    const defaultPreset = normalizeFlashbackPreset(raw.default_preset);
    const items: FlashbackMediaItem[] = [];

    if (Array.isArray(raw.items)) {
      for (const item of raw.items) {
        if (!isRecord(item) || !isValidUuid(item.media_id)) {
          continue;
        }
        const media = mediaMap.get(item.media_id);
        items.push({
          mediaId: item.media_id,
          url: media?.storageUrl ?? FALLBACK_COVER_URL,
          caption: typeof item.caption === 'string' ? item.caption : undefined,
        });
      }
    }

    const config: FlashbackConfig = {};
    if (defaultPreset) {
      config.defaultPreset = defaultPreset;
    }
    if (items.length > 0) {
      config.items = items;
    }
    return config;
  }

  private mapJournalBlock(
    row: { id: string; sort_order: number; block_type: string; payload: Json },
    mediaMap: Map<string, MediaLookupEntry>
  ): JournalBlock | null {
    if (!isRecord(row.payload)) {
      return null;
    }

    switch (row.block_type) {
      case 'heading': {
        const level = row.payload.level === 3 ? 3 : row.payload.level === 2 ? 2 : null;
        const text = typeof row.payload.text === 'string' ? row.payload.text.trim() : '';
        if (!level || !text) {
          return null;
        }
        return {
          id: row.id,
          sortOrder: row.sort_order,
          blockType: 'heading',
          payload: { level, text },
        };
      }
      case 'text': {
        const content = typeof row.payload.content === 'string' ? row.payload.content.trim() : '';
        if (!content) {
          return null;
        }
        return {
          id: row.id,
          sortOrder: row.sort_order,
          blockType: 'text',
          payload: { content },
        };
      }
      case 'image': {
        if (!isValidUuid(row.payload.media_id)) {
          return null;
        }
        const media = mediaMap.get(row.payload.media_id);
        return {
          id: row.id,
          sortOrder: row.sort_order,
          blockType: 'image',
          payload: {
            mediaId: row.payload.media_id,
            url: media?.storageUrl ?? FALLBACK_COVER_URL,
            caption: typeof row.payload.caption === 'string' ? row.payload.caption : undefined,
            aspectRatio:
              typeof row.payload.aspect_ratio === 'string' ? row.payload.aspect_ratio : undefined,
          },
        };
      }
      case 'dual_image': {
        if (!Array.isArray(row.payload.items) || row.payload.items.length !== 2) {
          return null;
        }
        const mappedItems = row.payload.items.map((item) => {
          if (!isRecord(item) || !isValidUuid(item.media_id)) {
            return null;
          }
          const media = mediaMap.get(item.media_id);
          return {
            mediaId: item.media_id,
            url: media?.storageUrl ?? FALLBACK_COVER_URL,
            caption: typeof item.caption === 'string' ? item.caption : undefined,
          };
        });
        if (!mappedItems[0] || !mappedItems[1]) {
          return null;
        }
        return {
          id: row.id,
          sortOrder: row.sort_order,
          blockType: 'dual_image',
          payload: {
            items: [mappedItems[0], mappedItems[1]],
          },
        };
      }
      default:
        return null;
    }
  }

  private sortJournalSummaries(items: PublicJournalSummary[]): PublicJournalSummary[] {
    return items.slice().sort((a, b) => {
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
  }

  async listPublishedTripsWithStops(): Promise<TripWithStops[]> {
    const client = this.getClient();

    const { data: tripsData, error: tripsError } = await client
      .from('trips')
      .select('id, slug, title, start_date, end_date, description, status')
      .eq('status', 'published')
      .order('start_date', { ascending: false, nullsFirst: false });

    if (tripsError) {
      throw formatSupabaseError('读取已发布旅程', tripsError);
    }

    const trips = tripsData ?? [];
    if (trips.length === 0) {
      return [];
    }

    const tripIds = trips.map((t) => t.id);
    const { data: stopsData, error: stopsError } = await client
      .from('trip_stops')
      .select('id, trip_id, location_id, stop_order, locations(name, lng, lat)')
      .in('trip_id', tripIds)
      .order('stop_order', { ascending: true });

    if (stopsError) {
      throw formatSupabaseError('读取旅程站点坐标', stopsError);
    }

    const stopsByTrip = new Map<string, TripStopPoint[]>();
    for (const rawStop of (stopsData ?? []) as unknown as SupabaseTripStopJoinRow[]) {
      const loc = rawStop.locations;
      if (
        !loc ||
        typeof loc.lng !== 'number' ||
        typeof loc.lat !== 'number' ||
        !Number.isFinite(loc.lng) ||
        !Number.isFinite(loc.lat)
      ) {
        continue;
      }
      const list = stopsByTrip.get(rawStop.trip_id) ?? [];
      list.push({
        id: rawStop.id,
        tripId: rawStop.trip_id,
        locationId: rawStop.location_id,
        stopOrder: rawStop.stop_order,
        locationName: loc.name,
        lng: loc.lng,
        lat: loc.lat,
      });
      stopsByTrip.set(rawStop.trip_id, list);
    }

    return trips.map((trip) => ({
      id: trip.id,
      slug: trip.slug,
      title: trip.title,
      startDate: trip.start_date,
      endDate: trip.end_date,
      description: trip.description,
      status: 'published',
      stops: (stopsByTrip.get(trip.id) ?? []).sort((a, b) => a.stopOrder - b.stopOrder),
    }));
  }

  async listLocationMapCards(tripId?: string | null): Promise<LocationMapCard[]> {
    const client = this.getClient();

    const [cardsResp, journalsResp, linksResp] = await Promise.all([
      client
        .from('location_map_cards')
        .select(
          'id, slug, name, country, region, lng, lat, stamp_code, description, published_journal_count, has_special_journal, resolved_thumb_path, resolved_storage_path'
        ),
      client.from('public_journals').select('id, public_trip_id'),
      client.from('journal_locations').select('journal_id, location_id'),
    ]);

    if (cardsResp.error) {
      throw formatSupabaseError('读取公开地图地点挂卡', cardsResp.error);
    }
    if (journalsResp.error) {
      throw formatSupabaseError('读取手记与旅程关系', journalsResp.error);
    }
    if (linksResp.error) {
      throw formatSupabaseError('读取手记与地点关系', linksResp.error);
    }

    const journalTripMap = new Map<string, string>();
    for (const j of (journalsResp.data ?? []) as SupabaseTripIdLookupRow[]) {
      if (j.public_trip_id) {
        journalTripMap.set(j.id, j.public_trip_id);
      }
    }

    const locationTripIdsMap = new Map<string, Set<string>>();
    for (const link of (linksResp.data ?? []) as SupabaseJournalByLocationJoinRow[]) {
      const publicTripId = journalTripMap.get(link.journal_id);
      if (!publicTripId) {
        continue;
      }
      const set = locationTripIdsMap.get(link.location_id) ?? new Set<string>();
      set.add(publicTripId);
      locationTripIdsMap.set(link.location_id, set);
    }

    const cards: LocationMapCard[] = ((cardsResp.data ?? []) as LocationMapCardViewRow[]).map(
      (row) => {
        const tripIds = Array.from(locationTripIdsMap.get(row.id) ?? []);
        return {
          id: row.id,
          slug: row.slug,
          name: row.name,
          country: row.country,
          region: row.region,
          lng: Number(row.lng),
          lat: Number(row.lat),
          stampCode: row.stamp_code,
          description: row.description,
          publishedJournalCount: Number(row.published_journal_count ?? 0),
          hasSpecialJournal: Boolean(row.has_special_journal),
          resolvedThumbUrl: this.resolvePath(row.resolved_thumb_path, client),
          resolvedStorageUrl: this.resolvePath(row.resolved_storage_path, client),
          tripIds,
        };
      }
    );

    if (tripId) {
      return cards.filter((card) => card.tripIds.includes(tripId));
    }

    return cards;
  }

  async listPublishedJournalsByLocation(locationId: string): Promise<PublicJournalSummary[]> {
    const client = this.getClient();

    const { data: linkRows, error: linkError } = await client
      .from('journal_locations')
      .select('journal_id')
      .eq('location_id', locationId);

    if (linkError) {
      throw formatSupabaseError('读取地点关联手记列表', linkError);
    }

    const journalIds = Array.from(new Set((linkRows ?? []).map((r) => r.journal_id)));
    if (journalIds.length === 0) {
      return [];
    }

    const { data: journalRows, error: journalError } = await client
      .from('public_journals')
      .select(
        'id, public_trip_id, title, slug, subtitle, excerpt, travel_date, node_type, cover_media_id, author_display_mode, display_author_label, flashback_config, published_at'
      )
      .in('id', journalIds);

    if (journalError) {
      throw formatSupabaseError('读取公开手记摘要', journalError);
    }

    const journals = (journalRows ?? []) as PublicJournalViewRow[];
    const coverIds = journals
      .map((j) => j.cover_media_id)
      .filter((id): id is string => isValidUuid(id));
    const mediaMap = await this.loadMediaMap(client, coverIds);

    const summaries: PublicJournalSummary[] = journals.map((j) => {
      const media = j.cover_media_id ? mediaMap.get(j.cover_media_id) : undefined;
      return {
        id: j.id,
        publicTripId: j.public_trip_id,
        slug: j.slug,
        title: j.title,
        subtitle: j.subtitle,
        excerpt: j.excerpt,
        travelDate: j.travel_date,
        publishedAt: j.published_at,
        nodeType: j.node_type,
        coverThumbUrl: media?.thumbUrl ?? FALLBACK_COVER_URL,
        authorDisplayMode: j.author_display_mode,
        displayAuthorLabel: j.display_author_label,
      };
    });

    return this.sortJournalSummaries(summaries);
  }

  async listAllPublishedJournals(): Promise<PublicJournalSearchItem[]> {
    const client = this.getClient();

    const [journalsResp, linksResp, tripsResp] = await Promise.all([
      client
        .from('public_journals')
        .select(
          'id, public_trip_id, title, slug, subtitle, excerpt, travel_date, node_type, cover_media_id, author_display_mode, display_author_label, flashback_config, published_at'
        ),
      client
        .from('journal_locations')
        .select('journal_id, location_id, is_primary, sort_order, locations(name, country, region)'),
      client.from('trips').select('id, title').eq('status', 'published'),
    ]);

    if (journalsResp.error) {
      throw formatSupabaseError('读取全部已发布手记', journalsResp.error);
    }
    if (linksResp.error) {
      throw formatSupabaseError('读取手记关联地点索引', linksResp.error);
    }
    if (tripsResp.error) {
      console.warn('读取旅程标题索引失败，已忽略:', tripsResp.error.message);
    }

    const journals = (journalsResp.data ?? []) as PublicJournalViewRow[];
    if (journals.length === 0) {
      return [];
    }

    const coverIds = journals
      .map((j) => j.cover_media_id)
      .filter((id): id is string => isValidUuid(id));
    const mediaMap = await this.loadMediaMap(client, coverIds);

    const tripTitleMap = new Map<string, string>();
    for (const t of (tripsResp.data ?? []) as SupabaseTripTitleRow[]) {
      tripTitleMap.set(t.id, t.title);
    }

    const locsByJournal = new Map<
      string,
      Array<PublicJournalSearchLocation & { isPrimary: boolean; sortOrder: number }>
    >();
    for (const raw of (linksResp.data ?? []) as unknown as SupabaseJournalSearchLocationJoinRow[]) {
      if (!raw.locations) {
        continue;
      }
      const list = locsByJournal.get(raw.journal_id) ?? [];
      list.push({
        locationId: raw.location_id,
        name: raw.locations.name,
        country: raw.locations.country,
        region: raw.locations.region,
        isPrimary: Boolean(raw.is_primary),
        sortOrder: Number(raw.sort_order ?? 0),
      });
      locsByJournal.set(raw.journal_id, list);
    }

    const items: PublicJournalSearchItem[] = journals.map((j) => {
      const media = j.cover_media_id ? mediaMap.get(j.cover_media_id) : undefined;
      const orderedLocs = (locsByJournal.get(j.id) ?? [])
        .slice()
        .sort((a, b) => {
          if (a.isPrimary !== b.isPrimary) {
            return a.isPrimary ? -1 : 1;
          }
          if (a.sortOrder !== b.sortOrder) {
            return a.sortOrder - b.sortOrder;
          }
          return a.locationId.localeCompare(b.locationId);
        })
        .map(({ locationId, name, country, region }) => ({
          locationId,
          name,
          country,
          region,
        }));

      const rawFb = j.flashback_config;
      const hasFlashbackItems =
        isRecord(rawFb) &&
        Array.isArray(rawFb.items) &&
        rawFb.items.some((item) => isRecord(item) && isValidUuid(item.media_id));

      return {
        id: j.id,
        publicTripId: j.public_trip_id,
        slug: j.slug,
        title: j.title,
        subtitle: j.subtitle,
        excerpt: j.excerpt,
        travelDate: j.travel_date,
        publishedAt: j.published_at,
        nodeType: j.node_type,
        coverThumbUrl: media?.thumbUrl ?? FALLBACK_COVER_URL,
        authorDisplayMode: j.author_display_mode,
        displayAuthorLabel: j.display_author_label,
        tripTitle: j.public_trip_id ? (tripTitleMap.get(j.public_trip_id) ?? null) : null,
        locations: orderedLocs,
        hasFlashbackItems,
      };
    });

    return this.sortJournalSummaries(items) as PublicJournalSearchItem[];
  }

  async getPublishedJournalBySlug(slug: string): Promise<PublicJournalDetail | null> {
    const cleanSlug = slug.trim();
    if (!cleanSlug) {
      return null;
    }

    const client = this.getClient();

    const { data: journalRow, error: journalError } = await client
      .from('public_journals')
      .select(
        'id, public_trip_id, title, slug, subtitle, excerpt, travel_date, node_type, cover_media_id, author_display_mode, display_author_label, flashback_config, published_at'
      )
      .eq('slug', cleanSlug)
      .maybeSingle();

    if (journalError) {
      throw formatSupabaseError('读取手记详情', journalError);
    }

    if (!journalRow) {
      return null;
    }

    const j = journalRow as PublicJournalViewRow;

    const [tripResp, locResp, blocksResp] = await Promise.all([
      j.public_trip_id
        ? client
            .from('trips')
            .select('title')
            .eq('id', j.public_trip_id)
            .eq('status', 'published')
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      client
        .from('journal_locations')
        .select('location_id, is_primary, sort_order, locations(slug, name, country, stamp_code)')
        .eq('journal_id', j.id),
      client
        .from('journal_blocks')
        .select('id, sort_order, block_type, payload')
        .eq('journal_id', j.id)
        .order('sort_order', { ascending: true }),
    ]);

    if (locResp.error) {
      throw formatSupabaseError('读取手记关联地点', locResp.error);
    }
    if (blocksResp.error) {
      throw formatSupabaseError('读取手记正文块', blocksResp.error);
    }
    if (tripResp.error) {
      console.warn('读取手记所属旅程标题失败，已忽略:', tripResp.error.message);
    }

    const rawBlocks = blocksResp.data ?? [];
    const mediaIds = new Set<string>();
    if (isValidUuid(j.cover_media_id)) {
      mediaIds.add(j.cover_media_id);
    }
    this.collectMediaIdsFromFlashback(j.flashback_config, mediaIds);
    for (const block of rawBlocks) {
      this.collectMediaIdsFromBlockPayload(block.block_type, block.payload, mediaIds);
    }

    const mediaMap = await this.loadMediaMap(client, mediaIds);

    const locations: PublicJournalLocationLink[] = (
      (locResp.data ?? []) as unknown as SupabaseJournalLocationJoinRow[]
    )
      .filter((row) => row.locations !== null)
      .map((row) => ({
        locationId: row.location_id,
        slug: row.locations!.slug,
        name: row.locations!.name,
        country: row.locations!.country,
        stampCode: row.locations!.stamp_code,
        isPrimary: Boolean(row.is_primary),
        sortOrder: Number(row.sort_order ?? 0),
      }))
      .sort((a, b) => {
        if (a.isPrimary !== b.isPrimary) {
          return a.isPrimary ? -1 : 1;
        }
        if (a.sortOrder !== b.sortOrder) {
          return a.sortOrder - b.sortOrder;
        }
        return a.locationId.localeCompare(b.locationId);
      });

    const blocks: JournalBlock[] = rawBlocks
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((row) => this.mapJournalBlock(row, mediaMap))
      .filter((block): block is JournalBlock => block !== null);

    const coverMedia = j.cover_media_id ? mediaMap.get(j.cover_media_id) : undefined;

    return {
      id: j.id,
      publicTripId: j.public_trip_id,
      slug: j.slug,
      title: j.title,
      subtitle: j.subtitle,
      excerpt: j.excerpt,
      travelDate: j.travel_date,
      publishedAt: j.published_at,
      nodeType: j.node_type,
      coverThumbUrl: coverMedia?.thumbUrl ?? FALLBACK_COVER_URL,
      coverStorageUrl: coverMedia?.storageUrl ?? FALLBACK_COVER_URL,
      authorDisplayMode: j.author_display_mode,
      displayAuthorLabel: j.display_author_label,
      tripTitle: tripResp.data?.title ?? null,
      flashbackConfig: this.mapFlashbackConfig(j.flashback_config, mediaMap),
      locations,
      blocks,
    };
  }
}

export const supabaseArchiveRepository = new SupabaseArchiveRepository();
