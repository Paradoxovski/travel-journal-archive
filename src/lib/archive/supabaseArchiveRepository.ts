import type {
  FlashbackConfig,
  FlashbackMediaItem,
  FlashbackPreset,
  JournalBlock,
} from '../../types/blocks';
import type {
  LocationMapCard,
  PublicGalleryPhoto,
  PublicJournalDetail,
  PublicJournalLocationLink,
  PublicJournalQuote,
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
import { normalizeFlashbackFraming } from '../../features/flashback/flashbackFraming';
import { isValidUuid } from '../../utils/uuid';
import {
  getMediaBucketName,
  getSupabaseClient,
  type TypedSupabaseClient,
} from '../supabase/client';
import type { PublicArchiveRepository } from './publicArchiveRepository';

function isRecord(value: Json | null | undefined): value is Record<string, Json | undefined> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
        const framing = normalizeFlashbackFraming({
          zoom: item.zoom,
          focusX: item.focus_x,
          focusY: item.focus_y,
        });
        items.push({
          mediaId: item.media_id,
          url: media?.storageUrl ?? FALLBACK_COVER_URL,
          caption: typeof item.caption === 'string' ? item.caption : undefined,
          zoom: framing.zoom,
          focusX: framing.focusX,
          focusY: framing.focusY,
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
          'id, slug, name, country, region, province, city, lng, lat, stamp_code, description, published_journal_count, has_special_journal, resolved_thumb_path, resolved_storage_path'
        ),
      client.from('public_journals').select('id, public_trip_id'),
      client.from('journal_locations').select('journal_id, location_id'),
    ]);

    let resolvedCardsData: LocationMapCardViewRow[] | null =
      (cardsResp.data as LocationMapCardViewRow[] | null) ?? null;
    if (cardsResp.error) {
      // 向后兼容：若远端数据库尚未执行 0011 迁移（42703 缺列），自动降级回旧列清单读取，不阻断公开地图
      const errMsg = cardsResp.error.message ?? '';
      const isMissingAdminCol =
        cardsResp.error.code === '42703' ||
        /\b(province|city)\b/i.test(errMsg);
      if (isMissingAdminCol) {
        const legacyResp = await client
          .from('location_map_cards')
          .select(
            'id, slug, name, country, region, lng, lat, stamp_code, description, published_journal_count, has_special_journal, resolved_thumb_path, resolved_storage_path'
          );
        if (legacyResp.error) {
          throw formatSupabaseError('读取公开地图地点挂卡', legacyResp.error);
        }
        resolvedCardsData = (legacyResp.data as LocationMapCardViewRow[] | null) ?? null;
      } else {
        throw formatSupabaseError('读取公开地图地点挂卡', cardsResp.error);
      }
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

    const cards: LocationMapCard[] = ((resolvedCardsData ?? []) as LocationMapCardViewRow[]).map(
      (row) => {
        const tripIds = Array.from(locationTripIdsMap.get(row.id) ?? []);
        return {
          id: row.id,
          slug: row.slug,
          name: row.name,
          country: row.country,
          region: row.region,
          province: row.province ?? null,
          city: row.city ?? null,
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

  async listPublishedJournalQuotes(): Promise<PublicJournalQuote[]> {
    const client = this.getClient();

    const journalsResp = await client
      .from('public_journals')
      .select('id, slug, title')
      .order('travel_date', { ascending: false });
    if (journalsResp.error) {
      throw formatSupabaseError('读取手记文字来源', journalsResp.error);
    }

    const journalRows = (journalsResp.data ?? []) as Array<
      Pick<PublicJournalViewRow, 'id' | 'slug' | 'title'>
    >;
    if (journalRows.length === 0) {
      return [];
    }

    const journalsById = new Map(journalRows.map((journal) => [journal.id, journal]));
    const blocksResp = await client
      .from('journal_blocks')
      .select('journal_id, sort_order, payload')
      .eq('block_type', 'text')
      .order('sort_order', { ascending: true });
    if (blocksResp.error) {
      throw formatSupabaseError('读取手记文字片段', blocksResp.error);
    }

    const blocksByJournal = new Map<
      string,
      Array<{ sortOrder: number; content: string }>
    >();
    for (const block of (blocksResp.data ?? []) as Array<{
      journal_id: string;
      sort_order: number;
      payload: Json;
    }>) {
      // 只认公开视图中的已发布 journals；即使管理员会话能看到草稿块也不会带入封面。
      if (!journalsById.has(block.journal_id) || !isRecord(block.payload)) {
        continue;
      }
      const content =
        typeof block.payload.content === 'string' ? block.payload.content.trim() : '';
      if (!content) {
        continue;
      }
      const rows = blocksByJournal.get(block.journal_id) ?? [];
      rows.push({ sortOrder: Number(block.sort_order ?? 0), content });
      blocksByJournal.set(block.journal_id, rows);
    }

    const quotes: PublicJournalQuote[] = [];
    for (const journal of journalRows) {
      const rows = (blocksByJournal.get(journal.id) ?? []).sort(
        (a, b) => a.sortOrder - b.sortOrder
      );
      for (const row of rows) {
        quotes.push({
          journalId: journal.id,
          journalSlug: journal.slug,
          journalTitle: journal.title,
          text: row.content,
        });
      }
    }
    return quotes;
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

  /**
   * 聚合动态旅行画廊真实公开照片：
   * - 仅查询公开视图与受 RLS 保护的已发布记录（绝不暴露草稿）
   * - 优先提取正文摄影块 → 特殊记忆闪回图 → 手记封面 → 地点自定义封面
   * - 按 mediaId 与 URL 双重去重并剔除默认占位图，仅关联经验证的公开主地点 UUID
   */
  async listPublicGalleryPhotos(): Promise<PublicGalleryPhoto[]> {
    const client = this.getClient();

    const [journalsResp, linksResp, cardsResp] = await Promise.all([
      client
        .from('public_journals')
        .select(
          'id, slug, public_trip_id, node_type, cover_media_id, flashback_config, travel_date, published_at'
        ),
      client
        .from('journal_locations')
        .select('journal_id, location_id, is_primary, sort_order'),
      client
        .from('location_map_cards')
        .select('id, has_special_journal, resolved_storage_path, resolved_thumb_path'),
    ]);

    if (journalsResp.error) {
      throw formatSupabaseError('读取画廊公开手记', journalsResp.error);
    }
    if (linksResp.error) {
      throw formatSupabaseError('读取画廊手记地点关系', linksResp.error);
    }
    if (cardsResp.error) {
      throw formatSupabaseError('读取画廊公开地点封面', cardsResp.error);
    }

    const journals = (journalsResp.data ?? []) as Pick<
      PublicJournalViewRow,
      | 'id'
      | 'slug'
      | 'public_trip_id'
      | 'node_type'
      | 'cover_media_id'
      | 'flashback_config'
      | 'travel_date'
      | 'published_at'
    >[];

    const publicCards = (cardsResp.data ?? []) as Pick<
      LocationMapCardViewRow,
      'id' | 'has_special_journal' | 'resolved_storage_path' | 'resolved_thumb_path'
    >[];
    const validLocationIds = new Set(publicCards.map((c) => c.id));

    // 为每篇公开手记按 is_primary DESC, sort_order ASC 计算唯一真实主地点
    const linksByJournal = new Map<
      string,
      Array<{ locationId: string; isPrimary: boolean; sortOrder: number }>
    >();
    for (const rawLink of linksResp.data ?? []) {
      if (!validLocationIds.has(rawLink.location_id)) {
        continue;
      }
      const list = linksByJournal.get(rawLink.journal_id) ?? [];
      list.push({
        locationId: rawLink.location_id,
        isPrimary: Boolean(rawLink.is_primary),
        sortOrder: Number(rawLink.sort_order ?? 0),
      });
      linksByJournal.set(rawLink.journal_id, list);
    }

    const primaryLocationByJournal = new Map<string, string | null>();
    for (const j of journals) {
      const candidates = (linksByJournal.get(j.id) ?? []).slice().sort((a, b) => {
        if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.locationId.localeCompare(b.locationId);
      });
      primaryLocationByJournal.set(j.id, candidates[0]?.locationId ?? null);
    }

    // 读取公开手记下的图片正文块（若表策略限制则静默降级至封面与闪回图，不阻断画廊）
    let imageBlocks: Array<{
      journal_id: string;
      sort_order: number;
      block_type: string;
      payload: Json;
    }> = [];
    if (journals.length > 0) {
      const blockResp = await client
        .from('journal_blocks')
        .select('journal_id, sort_order, block_type, payload')
        .in(
          'journal_id',
          journals.map((j) => j.id)
        )
        .in('block_type', ['image', 'dual_image'])
        .order('sort_order', { ascending: true });
      if (!blockResp.error && blockResp.data) {
        imageBlocks = blockResp.data;
      }
    }

    const mediaIds = new Set<string>();
    for (const b of imageBlocks) {
      this.collectMediaIdsFromBlockPayload(b.block_type, b.payload, mediaIds);
    }
    for (const j of journals) {
      if (isValidUuid(j.cover_media_id)) {
        mediaIds.add(j.cover_media_id);
      }
      this.collectMediaIdsFromFlashback(j.flashback_config, mediaIds);
    }
    const mediaMap = await this.loadMediaMap(client, mediaIds);

    // 地点封面通过视图返回存储路径，按唯一路径找到真实媒体 UUID 供点赞使用。
    const coverPaths = Array.from(new Set(publicCards.flatMap((card) =>
      card.resolved_storage_path ? [card.resolved_storage_path] : []
    )));
    const mediaIdByStoragePath = new Map<string, string>();
    if (coverPaths.length > 0) {
      const coverMediaResp = await client
        .from('media')
        .select('id, storage_path')
        .in('storage_path', coverPaths);
      if (coverMediaResp.error) {
        console.warn('读取地点封面媒体标识失败，保留照片展示:', coverMediaResp.error.message);
      } else {
        for (const row of coverMediaResp.data ?? []) {
          if (isValidUuid(row.id)) mediaIdByStoragePath.set(row.storage_path, row.id);
        }
      }
    }

    const blocksByJournal = new Map<string, typeof imageBlocks>();
    for (const b of imageBlocks) {
      const list = blocksByJournal.get(b.journal_id) ?? [];
      list.push(b);
      blocksByJournal.set(b.journal_id, list);
    }

    const sortedJournals = journals.slice().sort((a, b) => {
      if (a.travel_date !== b.travel_date) {
        return a.travel_date < b.travel_date ? 1 : -1;
      }
      return (b.published_at ?? '').localeCompare(a.published_at ?? '');
    });

    const photos: PublicGalleryPhoto[] = [];
    const seenMediaIds = new Set<string>();
    const seenUrls = new Set<string>();

    const pushPhoto = (candidate: {
      id: string;
      mediaId: string | null;
      storageUrl: string;
      thumbUrl: string;
      locationId: string | null;
      journalSlug: string | null;
      tripId: string | null;
      isSpecial: boolean;
    }) => {
      if (
        !candidate.storageUrl ||
        candidate.storageUrl.endsWith(FALLBACK_COVER_URL) ||
        seenMediaIds.has(candidate.id) ||
        seenUrls.has(candidate.storageUrl)
      ) {
        return;
      }
      seenMediaIds.add(candidate.id);
      seenUrls.add(candidate.storageUrl);
      photos.push(candidate);
    };

    // 1) 正文摄影块（视觉叙事最丰富）
    for (const j of sortedJournals) {
      const locationId = primaryLocationByJournal.get(j.id) ?? null;
      const isSpecial = j.node_type === 'special';
      const blocks = blocksByJournal.get(j.id) ?? [];
      for (const b of blocks) {
        if (!isRecord(b.payload)) continue;
        if (b.block_type === 'image' && isValidUuid(b.payload.media_id)) {
          const media = mediaMap.get(b.payload.media_id);
          if (media) {
            pushPhoto({
              id: b.payload.media_id,
              mediaId: b.payload.media_id,
              storageUrl: media.storageUrl,
              thumbUrl: media.thumbUrl,
              locationId,
              journalSlug: j.slug,
              tripId: j.public_trip_id,
              isSpecial,
            });
          }
        } else if (b.block_type === 'dual_image' && Array.isArray(b.payload.items)) {
          for (const item of b.payload.items) {
            if (isRecord(item) && isValidUuid(item.media_id)) {
              const media = mediaMap.get(item.media_id);
              if (media) {
                pushPhoto({
                  id: item.media_id,
                mediaId: item.media_id,
                  storageUrl: media.storageUrl,
                  thumbUrl: media.thumbUrl,
                  locationId,
                  journalSlug: j.slug,
                  tripId: j.public_trip_id,
                  isSpecial,
                });
              }
            }
          }
        }
      }
    }

    // 2) 特殊记忆闪回照片
    for (const j of sortedJournals) {
      const locationId = primaryLocationByJournal.get(j.id) ?? null;
      const rawFb = j.flashback_config;
      if (!isRecord(rawFb) || !Array.isArray(rawFb.items)) continue;
      for (const item of rawFb.items) {
        if (isRecord(item) && isValidUuid(item.media_id)) {
          const media = mediaMap.get(item.media_id);
          if (media) {
            pushPhoto({
              id: item.media_id,
              mediaId: item.media_id,
              storageUrl: media.storageUrl,
              thumbUrl: media.thumbUrl,
              locationId,
              journalSlug: j.slug,
              tripId: j.public_trip_id,
              isSpecial: true,
            });
          }
        }
      }
    }

    // 3) 手记封面
    for (const j of sortedJournals) {
      if (!isValidUuid(j.cover_media_id)) continue;
      const media = mediaMap.get(j.cover_media_id);
      if (!media) continue;
      pushPhoto({
        id: j.cover_media_id,
        mediaId: j.cover_media_id,
        storageUrl: media.storageUrl,
        thumbUrl: media.thumbUrl,
        locationId: primaryLocationByJournal.get(j.id) ?? null,
        journalSlug: j.slug,
        tripId: j.public_trip_id,
        isSpecial: j.node_type === 'special',
      });
    }

    // 4) 公开地点自定义封面补充
    for (const card of publicCards) {
      const storageUrl = this.resolvePath(card.resolved_storage_path, client);
      const thumbUrl = this.resolvePath(card.resolved_thumb_path, client);
      pushPhoto({
        id: `loc-cover:${card.id}`,
        mediaId: card.resolved_storage_path
          ? mediaIdByStoragePath.get(card.resolved_storage_path) ?? null
          : null,
        storageUrl,
        thumbUrl,
        locationId: card.id,
        journalSlug: null,
        tripId: null,
        isSpecial: Boolean(card.has_special_journal),
      });
    }

    return photos;
  }
}

export const supabaseArchiveRepository = new SupabaseArchiveRepository();
