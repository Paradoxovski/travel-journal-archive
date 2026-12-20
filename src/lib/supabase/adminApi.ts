import type {
  DeleteMediaCheckedResult,
  JournalLocationRow,
  JournalNodeType,
  JournalRow,
  JournalStatus,
  LocationRow,
  MediaRow,
  PermissionStatus,
  TripRow,
  TripStatus,
  TripStopRow,
} from '../db/database.types';
import type { AuthorDisplayMode } from '../../types/domain';
import { getSupabaseClient } from './client';

export interface AdminTripWithStops extends TripRow {
  stops: Array<TripStopRow & { location_name: string }>;
}

export interface AdminJournalWithLocations extends JournalRow {
  location_links: JournalLocationRow[];
}

export interface AdminDashboardStats {
  tripCount: number;
  locationCount: number;
  mediaCount: number;
  journalDraftCount: number;
  journalPublishedCount: number;
  journalArchivedCount: number;
  pendingJournals: Array<Pick<JournalRow, 'id' | 'title' | 'slug' | 'travel_date' | 'status'>>;
}

export interface MediaReferenceSummary {
  tripCovers: number;
  locationCovers: number;
  journalCovers: number;
  blockRefs: number;
  flashbackRefs: number;
  total: number;
}

export async function fetchAdminDashboardStats(): Promise<AdminDashboardStats> {
  const client = getSupabaseClient();
  const [tripsResp, locsResp, mediaResp, journalsResp] = await Promise.all([
    client.from('trips').select('id', { count: 'exact', head: true }),
    client.from('locations').select('id', { count: 'exact', head: true }),
    client.from('media').select('id', { count: 'exact', head: true }),
    client
      .from('journals')
      .select('id, title, slug, travel_date, status, permission_status')
      .order('travel_date', { ascending: false }),
  ]);

  if (tripsResp.error) throw tripsResp.error;
  if (locsResp.error) throw locsResp.error;
  if (mediaResp.error) throw mediaResp.error;
  if (journalsResp.error) throw journalsResp.error;

  const journals = journalsResp.data ?? [];
  const pendingJournals = journals
    .filter((j) => j.permission_status === 'pending')
    .map((j) => ({
      id: j.id,
      title: j.title,
      slug: j.slug,
      travel_date: j.travel_date,
      status: j.status,
    }));

  return {
    tripCount: tripsResp.count ?? 0,
    locationCount: locsResp.count ?? 0,
    mediaCount: mediaResp.count ?? 0,
    journalDraftCount: journals.filter((j) => j.status === 'draft').length,
    journalPublishedCount: journals.filter((j) => j.status === 'published').length,
    journalArchivedCount: journals.filter((j) => j.status === 'archived').length,
    pendingJournals,
  };
}

// ============================================================================
// Trips & trip_stops CRUD
// ============================================================================
export async function listAdminTripsWithStops(): Promise<AdminTripWithStops[]> {
  const client = getSupabaseClient();
  const [tripsResp, stopsResp, locsResp] = await Promise.all([
    client.from('trips').select('*').order('created_at', { ascending: false }),
    client.from('trip_stops').select('*').order('stop_order', { ascending: true }),
    client.from('locations').select('id, name'),
  ]);

  if (tripsResp.error) throw tripsResp.error;
  if (stopsResp.error) throw stopsResp.error;
  if (locsResp.error) throw locsResp.error;

  const locNameMap = new Map<string, string>();
  for (const loc of locsResp.data ?? []) {
    locNameMap.set(loc.id, loc.name);
  }

  const stopsByTrip = new Map<string, Array<TripStopRow & { location_name: string }>>();
  for (const s of stopsResp.data ?? []) {
    const arr = stopsByTrip.get(s.trip_id) ?? [];
    arr.push({
      ...s,
      location_name: locNameMap.get(s.location_id) ?? '未知地点',
    });
    stopsByTrip.set(s.trip_id, arr);
  }

  return (tripsResp.data ?? []).map((t) => ({
    ...t,
    stops: (stopsByTrip.get(t.id) ?? []).sort((a, b) => a.stop_order - b.stop_order),
  }));
}

export interface TripUpsertInput {
  title: string;
  slug: string;
  start_date: string | null;
  end_date: string | null;
  description: string | null;
  cover_media_id: string | null;
  status: TripStatus;
}

export async function createTrip(input: TripUpsertInput): Promise<TripRow> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('trips')
    .insert({
      title: input.title.trim(),
      slug: input.slug.trim(),
      start_date: input.start_date || null,
      end_date: input.end_date || null,
      description: input.description?.trim() || null,
      cover_media_id: input.cover_media_id || null,
      status: input.status,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateTrip(id: string, input: Partial<TripUpsertInput>): Promise<TripRow> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('trips')
    .update({
      ...input,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteTrip(id: string): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from('trips').delete().eq('id', id);
  if (error) throw error;
}

export async function addTripStop(
  tripId: string,
  locationId: string,
  stopOrder: number,
  arrivalDate: string | null = null,
  notes: string | null = null
): Promise<TripStopRow> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('trip_stops')
    .insert({
      trip_id: tripId,
      location_id: locationId,
      stop_order: stopOrder,
      arrival_date: arrivalDate || null,
      notes: notes?.trim() || null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteTripStop(stopId: string): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from('trip_stops').delete().eq('id', stopId);
  if (error) throw error;
}

/** 强制调用单事务重排 RPC（先锁父行再延迟 DEFERRABLE 唯一约束，严禁前端循环 UPDATE） */
export async function reorderTripStops(
  tripId: string,
  orderedStopIds: string[]
): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.rpc('admin_reorder_trip_stops', {
    p_trip_id: tripId,
    p_ordered_stop_ids: orderedStopIds,
  });
  if (error) throw error;
}

// ============================================================================
// Locations CRUD
// ============================================================================
export async function listAdminLocations(): Promise<LocationRow[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('locations')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export interface LocationUpsertInput {
  name: string;
  slug: string;
  country: string;
  region: string | null;
  lng: number;
  lat: number;
  stamp_code: string | null;
  description: string | null;
  cover_media_id: string | null;
}

export async function createLocation(input: LocationUpsertInput): Promise<LocationRow> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('locations')
    .insert({
      name: input.name.trim(),
      slug: input.slug.trim(),
      country: input.country.trim(),
      region: input.region?.trim() || null,
      lng: input.lng,
      lat: input.lat,
      stamp_code: input.stamp_code?.trim() || null,
      description: input.description?.trim() || null,
      cover_media_id: input.cover_media_id || null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateLocation(
  id: string,
  input: Partial<LocationUpsertInput>
): Promise<LocationRow> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('locations')
    .update({
      ...input,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteLocation(id: string): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from('locations').delete().eq('id', id);
  if (error) throw error;
}

// ============================================================================
// Journals & journal_locations CRUD
// ============================================================================
export async function listAdminJournals(): Promise<AdminJournalWithLocations[]> {
  const client = getSupabaseClient();
  const [jResp, jlResp] = await Promise.all([
    client.from('journals').select('*').order('travel_date', { ascending: false }),
    client.from('journal_locations').select('*').order('sort_order', { ascending: true }),
  ]);

  if (jResp.error) throw jResp.error;
  if (jlResp.error) throw jlResp.error;

  const linksByJournal = new Map<string, JournalLocationRow[]>();
  for (const link of jlResp.data ?? []) {
    const arr = linksByJournal.get(link.journal_id) ?? [];
    arr.push(link);
    linksByJournal.set(link.journal_id, arr);
  }

  return (jResp.data ?? []).map((j) => ({
    ...j,
    location_links: (linksByJournal.get(j.id) ?? []).sort((a, b) => a.sort_order - b.sort_order),
  }));
}

export interface JournalUpsertInput {
  trip_id: string | null;
  title: string;
  slug: string;
  subtitle: string | null;
  excerpt: string | null;
  travel_date: string;
  node_type: JournalNodeType;
  status: JournalStatus;
  cover_media_id: string | null;
  author_name: string | null;
  author_nickname: string | null;
  author_display_mode: AuthorDisplayMode;
  contributor_note: string | null;
  permission_status: PermissionStatus;
  permission_note: string | null;
}

export async function createJournal(input: JournalUpsertInput): Promise<JournalRow> {
  const client = getSupabaseClient();
  const publishedAt = input.status === 'published' ? new Date().toISOString() : null;
  const { data, error } = await client
    .from('journals')
    .insert({
      trip_id: input.trip_id || null,
      title: input.title.trim(),
      slug: input.slug.trim(),
      subtitle: input.subtitle?.trim() || null,
      excerpt: input.excerpt?.trim() || null,
      travel_date: input.travel_date,
      node_type: input.node_type,
      status: input.status,
      cover_media_id: input.cover_media_id || null,
      author_name: input.author_name?.trim() || null,
      author_nickname: input.author_nickname?.trim() || null,
      author_display_mode: input.author_display_mode,
      contributor_note: input.contributor_note?.trim() || null,
      permission_status: input.permission_status,
      permission_note: input.permission_note?.trim() || null,
      published_at: publishedAt,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateJournal(
  id: string,
  input: Partial<JournalUpsertInput>,
  existingPublishedAt?: string | null
): Promise<JournalRow> {
  const client = getSupabaseClient();
  const payload: Partial<JournalRow> = {
    ...input,
    updated_at: new Date().toISOString(),
  };
  if (input.status === 'published' && !existingPublishedAt) {
    payload.published_at = new Date().toISOString();
  }
  const { data, error } = await client
    .from('journals')
    .update(payload)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteJournal(id: string): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from('journals').delete().eq('id', id);
  if (error) throw error;
}

/** 同步手记与多个地点的关联及唯一主地点（确保至多一个 is_primary = true） */
export async function syncJournalLocations(
  journalId: string,
  links: Array<{ location_id: string; is_primary: boolean; sort_order: number }>
): Promise<void> {
  const client = getSupabaseClient();
  const { error: delError } = await client
    .from('journal_locations')
    .delete()
    .eq('journal_id', journalId);
  if (delError) throw delError;

  if (links.length === 0) {
    return;
  }

  let primarySeen = false;
  const rows: JournalLocationRow[] = links.map((link, idx) => {
    const isPrimary = link.is_primary && !primarySeen;
    if (isPrimary) {
      primarySeen = true;
    }
    return {
      journal_id: journalId,
      location_id: link.location_id,
      is_primary: isPrimary,
      sort_order: idx,
    };
  });

  const { error: insError } = await client.from('journal_locations').insert(rows);
  if (insError) throw insError;
}

// ============================================================================
// Media CRUD & 受控删图 RPC
// ============================================================================
export async function listAdminMedia(): Promise<MediaRow[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('media')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export interface InsertMediaInput {
  storage_path: string;
  thumb_path: string;
  width: number;
  height: number;
  mime_type: string;
  size_bytes: number;
  exif_stripped: boolean;
  alt_text?: string | null;
}

export async function insertMediaRecord(input: InsertMediaInput): Promise<MediaRow> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('media')
    .insert({
      storage_path: input.storage_path,
      thumb_path: input.thumb_path,
      width: input.width,
      height: input.height,
      mime_type: input.mime_type,
      size_bytes: input.size_bytes,
      exif_stripped: input.exif_stripped,
      alt_text: input.alt_text?.trim() || null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateMediaAltText(id: string, altText: string | null): Promise<MediaRow> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('media')
    .update({
      alt_text: altText?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

/** UI 预检引用计数（仅作删除确认弹窗提示，真正拦截由数据库 RPC 原子校验） */
export async function fetchMediaReferenceSummary(
  mediaId: string
): Promise<MediaReferenceSummary> {
  const client = getSupabaseClient();
  const [tripsResp, locsResp, jCoverResp, blocksResp, jFbResp] = await Promise.all([
    client.from('trips').select('id', { count: 'exact', head: true }).eq('cover_media_id', mediaId),
    client
      .from('locations')
      .select('id', { count: 'exact', head: true })
      .eq('cover_media_id', mediaId),
    client
      .from('journals')
      .select('id', { count: 'exact', head: true })
      .eq('cover_media_id', mediaId),
    client.from('journal_blocks').select('block_type, payload'),
    client.from('journals').select('flashback_config'),
  ]);

  let blockRefs = 0;
  for (const b of blocksResp.data ?? []) {
    const p = b.payload;
    if (typeof p !== 'object' || p === null || Array.isArray(p)) continue;
    if (b.block_type === 'image' && p.media_id === mediaId) {
      blockRefs += 1;
    } else if (b.block_type === 'dual_image' && Array.isArray(p.items)) {
      if (
        p.items.some(
          (item) => typeof item === 'object' && item !== null && !Array.isArray(item) && item.media_id === mediaId
        )
      ) {
        blockRefs += 1;
      }
    }
  }

  let flashbackRefs = 0;
  for (const j of jFbResp.data ?? []) {
    const fb = j.flashback_config;
    if (typeof fb !== 'object' || fb === null || Array.isArray(fb) || !Array.isArray(fb.items)) {
      continue;
    }
    if (
      fb.items.some(
        (item) => typeof item === 'object' && item !== null && !Array.isArray(item) && item.media_id === mediaId
      )
    ) {
      flashbackRefs += 1;
    }
  }

  const tripCovers = tripsResp.count ?? 0;
  const locationCovers = locsResp.count ?? 0;
  const journalCovers = jCoverResp.count ?? 0;
  return {
    tripCovers,
    locationCovers,
    journalCovers,
    blockRefs,
    flashbackRefs,
    total: tripCovers + locationCovers + journalCovers + blockRefs + flashbackRefs,
  };
}

/** 唯一合法的管理员删图数据库入口（严禁直接 DELETE public.media） */
export async function callAdminDeleteMediaChecked(
  mediaId: string
): Promise<DeleteMediaCheckedResult[]> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('admin_delete_media_checked', {
    p_media_id: mediaId,
  });
  if (error) throw error;
  return data ?? [];
}
