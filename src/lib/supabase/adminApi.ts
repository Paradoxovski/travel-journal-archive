import type {
  DeleteMediaCheckedResult,
  JournalBlockRow,
  JournalBlockType,
  JournalLocationRow,
  JournalNodeType,
  JournalRow,
  JournalStatus,
  Json,
  LocationRow,
  MediaFolderRow,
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
  recentJournals: Array<
    Pick<
      JournalRow,
      | 'id'
      | 'title'
      | 'slug'
      | 'travel_date'
      | 'status'
      | 'permission_status'
      | 'author_name'
      | 'author_display_mode'
      | 'updated_at'
    >
  >;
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
      .select(
        'id, title, slug, travel_date, status, permission_status, author_name, author_display_mode, updated_at'
      )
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
    recentJournals: journals
      .slice()
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(0, 5),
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
  province?: string | null;
  city?: string | null;
  lng: number;
  lat: number;
  stamp_code: string | null;
  description: string | null;
  cover_media_id: string | null;
}

function isMissingProvinceCityColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    /\b(province|city)\b/i.test(error.message ?? '')
  );
}

export async function createLocation(input: LocationUpsertInput): Promise<LocationRow> {
  const client = getSupabaseClient();
  const baseRow: LocationUpsertInput = {
    name: input.name.trim(),
    slug: input.slug.trim(),
    country: input.country.trim(),
    region: input.region?.trim() || null,
    lng: input.lng,
    lat: input.lat,
    stamp_code: input.stamp_code?.trim() || null,
    description: input.description?.trim() || null,
    cover_media_id: input.cover_media_id || null,
  };
  const insertRow: LocationUpsertInput = { ...baseRow };
  if (input.province !== undefined) {
    insertRow.province = input.province?.trim() || null;
  }
  if (input.city !== undefined) {
    insertRow.city = input.city?.trim() || null;
  }
  const { data, error } = await client
    .from('locations')
    .insert(insertRow)
    .select('*')
    .single();
  if (error) {
    // 向后兼容：若云端数据库尚未应用 0011 迁移，去掉 province/city 自动降级保存，不阻断后台新建地点
    if (
      (insertRow.province !== undefined || insertRow.city !== undefined) &&
      isMissingProvinceCityColumnError(error)
    ) {
      const retry = await client
        .from('locations')
        .insert(baseRow)
        .select('*')
        .single();
      if (retry.error) throw retry.error;
      return retry.data;
    }
    throw error;
  }
  return data;
}

export async function updateLocation(
  id: string,
  input: Partial<LocationUpsertInput>
): Promise<LocationRow> {
  const client = getSupabaseClient();
  const patch: Partial<LocationUpsertInput> & { updated_at: string } = {
    ...input,
    updated_at: new Date().toISOString(),
  };
  if (patch.province !== undefined) {
    patch.province = patch.province?.trim() || null;
  }
  if (patch.city !== undefined) {
    patch.city = patch.city?.trim() || null;
  }
  const { data, error } = await client
    .from('locations')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single();
  if (error) {
    // 向后兼容：若云端数据库尚未应用 0011 迁移，去掉 province/city 自动降级保存，不阻断后台编辑地点
    if (
      (patch.province !== undefined || patch.city !== undefined) &&
      isMissingProvinceCityColumnError(error)
    ) {
      const { province: _p, city: _c, ...legacyPatch } = patch;
      const retry = await client
        .from('locations')
        .update(legacyPatch)
        .eq('id', id)
        .select('*')
        .single();
      if (retry.error) throw retry.error;
      return retry.data;
    }
    throw error;
  }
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
  flashback_config?: Json;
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

export interface AdminJournalEditorData {
  journal: JournalRow;
  locationLinks: JournalLocationRow[];
  blocks: JournalBlockRow[];
  trips: AdminTripWithStops[];
  locations: LocationRow[];
  media: MediaRow[];
}

/** 一次性读取编辑器所需的手记详情、关联地点、有序正文块与可选资源列表 */
export async function getAdminJournalEditorData(
  journalId: string
): Promise<AdminJournalEditorData | null> {
  const client = getSupabaseClient();
  const [jResp, jlResp, bResp, trips, locations, media] = await Promise.all([
    client.from('journals').select('*').eq('id', journalId).maybeSingle(),
    client
      .from('journal_locations')
      .select('*')
      .eq('journal_id', journalId)
      .order('sort_order', { ascending: true }),
    client
      .from('journal_blocks')
      .select('*')
      .eq('journal_id', journalId)
      .order('sort_order', { ascending: true }),
    listAdminTripsWithStops(),
    listAdminLocations(),
    listAdminMedia(),
  ]);

  if (jResp.error) throw jResp.error;
  if (jlResp.error) throw jlResp.error;
  if (bResp.error) throw bResp.error;

  if (!jResp.data) {
    return null;
  }

  return {
    journal: jResp.data,
    locationLinks: (jlResp.data ?? []).sort((a, b) => a.sort_order - b.sort_order),
    blocks: (bResp.data ?? []).sort((a, b) => a.sort_order - b.sort_order),
    trips,
    locations,
    media,
  };
}

export interface SaveJournalBlockInput {
  id: string | null;
  block_type: JournalBlockType;
  payload: Json;
}

/**
 * 安全保存手记全部正文块与顺序（严禁直接循环覆写 sort_order 撞 23505）：
 * 1. 先查询数据库现存块并删除已移除的块；
 * 2. 对保留的已有块仅 UPDATE block_type / payload / updated_at（不动 sort_order）；
 * 3. 对新增块使用 maxExistingSortOrder + 1.. 依次 INSERT 并取回真实 UUID；
 * 4. 最终若非空，调用单事务 RPC admin_reorder_journal_blocks 原子写入 1..N。
 */
export async function saveJournalBlocksOrdered(
  journalId: string,
  orderedInputs: readonly SaveJournalBlockInput[]
): Promise<JournalBlockRow[]> {
  const client = getSupabaseClient();

  const { data: existingRows, error: listErr } = await client
    .from('journal_blocks')
    .select('id, sort_order')
    .eq('journal_id', journalId);
  if (listErr) throw listErr;

  const existing = existingRows ?? [];
  const keepIds = new Set(
    orderedInputs.map((b) => b.id).filter((id): id is string => Boolean(id))
  );

  // 1. 删除已被移除的旧块
  const removedIds = existing.map((r) => r.id).filter((id) => !keepIds.has(id));
  if (removedIds.length > 0) {
    const { error: delErr } = await client
      .from('journal_blocks')
      .delete()
      .eq('journal_id', journalId)
      .in('id', removedIds);
    if (delErr) throw delErr;
  }

  let nextTempOrder = existing.reduce((max, r) => Math.max(max, r.sort_order), 0) + 1;
  const finalOrderedIds: string[] = [];
  const nowIso = new Date().toISOString();

  // 2 & 3. 更新已有块内容 / 插入新增块（用临时高位序号避免撞 DEFERRABLE 唯一约束）
  for (const item of orderedInputs) {
    if (item.id && existing.some((e) => e.id === item.id)) {
      const { error: updErr } = await client
        .from('journal_blocks')
        .update({
          block_type: item.block_type,
          payload: item.payload,
          updated_at: nowIso,
        })
        .eq('id', item.id)
        .eq('journal_id', journalId);
      if (updErr) throw updErr;
      finalOrderedIds.push(item.id);
    } else {
      const tempOrder = nextTempOrder++;
      const { data: insRow, error: insErr } = await client
        .from('journal_blocks')
        .insert({
          journal_id: journalId,
          sort_order: tempOrder,
          block_type: item.block_type,
          payload: item.payload,
        })
        .select('id')
        .single();
      if (insErr) throw insErr;
      finalOrderedIds.push(insRow.id);
    }
  }

  // 4. 调用单事务安全重排 RPC 规范写入 1..N
  if (finalOrderedIds.length > 0) {
    const { error: reorderErr } = await client.rpc('admin_reorder_journal_blocks', {
      p_journal_id: journalId,
      p_ordered_block_ids: finalOrderedIds,
    });
    if (reorderErr) throw reorderErr;
  }

  const { data: refreshed, error: refreshErr } = await client
    .from('journal_blocks')
    .select('*')
    .eq('journal_id', journalId)
    .order('sort_order', { ascending: true });
  if (refreshErr) throw refreshErr;

  return refreshed ?? [];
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
  folder_id?: string | null;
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
      folder_id: input.folder_id ?? null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

// ============================================================================
// Media Folders CRUD（方案 B：删除文件夹由 ON DELETE SET NULL 安全置空，绝不删照片）
// ============================================================================
export async function listMediaFolders(): Promise<MediaFolderRow[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('media_folders')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function createMediaFolder(
  name: string,
  sortOrder = 0,
  parentId: string | null = null
): Promise<MediaFolderRow> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('请输入文件夹名称。');
  }
  const client = getSupabaseClient();
  const payload: { name: string; sort_order: number; parent_id?: string | null } = {
    name: cleanName,
    sort_order: Math.max(0, Math.floor(sortOrder)),
  };
  if (parentId !== null) {
    payload.parent_id = parentId;
  }
  const { data, error } = await client
    .from('media_folders')
    .insert(payload)
    .select('*')
    .single();
  if (error) {
    if (
      parentId !== null &&
      (error.message?.includes('parent_id') || error.code === 'PGRST204')
    ) {
      throw new Error(
        '云端数据库尚未应用嵌套文件夹迁移（Migration 0009: parent_id 列）。请联系项目所有者执行 supabase/migrations/20260101000900_media_folders_nesting.sql 后再创建子文件夹。'
      );
    }
    throw error;
  }
  return data;
}

/** 移动媒体文件夹至新的父文件夹（parentId = null 表示移动到顶层根目录） */
export async function moveMediaFolderParent(
  folderId: string,
  parentId: string | null
): Promise<MediaFolderRow> {
  if (parentId === folderId) {
    throw new Error('不能将文件夹移动到自身内部。');
  }
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('media_folders')
    .update({ parent_id: parentId, updated_at: new Date().toISOString() })
    .eq('id', folderId)
    .select('*')
    .single();
  if (error) {
    if (error.message?.includes('parent_id') || error.code === 'PGRST204') {
      throw new Error(
        '云端数据库尚未应用嵌套文件夹迁移（Migration 0009: parent_id 列），暂无法调整文件夹层级。'
      );
    }
    throw error;
  }
  return data;
}

export async function renameMediaFolder(
  folderId: string,
  name: string
): Promise<MediaFolderRow> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('文件夹名称不能为空。');
  }
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('media_folders')
    .update({ name: cleanName, updated_at: new Date().toISOString() })
    .eq('id', folderId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function reorderMediaFolders(
  orderedFolderIds: readonly string[]
): Promise<void> {
  const client = getSupabaseClient();
  const now = new Date().toISOString();
  await Promise.all(
    orderedFolderIds.map(async (id, index) => {
      const { error } = await client
        .from('media_folders')
        .update({ sort_order: index, updated_at: now })
        .eq('id', id);
      if (error) throw error;
    })
  );
}

/** 删除媒体文件夹：数据库 ON DELETE SET NULL 会自动将原照片移回未分组，绝不删除照片或 Storage 文件 */
export async function deleteMediaFolder(folderId: string): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from('media_folders').delete().eq('id', folderId);
  if (error) throw error;
}

/** 批量将照片移动到指定文件夹（folderId = null 表示移回未分组） */
export async function moveMediaToFolder(
  mediaIds: readonly string[],
  folderId: string | null
): Promise<void> {
  if (mediaIds.length === 0) {
    return;
  }
  const client = getSupabaseClient();
  const { error } = await client
    .from('media')
    .update({
      folder_id: folderId,
      updated_at: new Date().toISOString(),
    })
    .in('id', Array.from(mediaIds));
  if (error) throw error;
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
