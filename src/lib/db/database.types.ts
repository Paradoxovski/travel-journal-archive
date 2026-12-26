/* 数据库 Schema 严格 TypeScript 类型映射（对齐 V1.1.1 DATABASE_SCHEMA：8 表 + 2 公开视图 + RPC） */

import type { AuthorDisplayMode } from '../../types/domain';

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type TripStatus = 'draft' | 'published';
export type JournalStatus = 'draft' | 'published' | 'archived';
export type JournalNodeType = 'normal' | 'special';
export type PermissionStatus = 'pending' | 'self' | 'authorized';
export type JournalBlockType = 'heading' | 'text' | 'image' | 'dual_image';

export type MediaFolderRow = {
  id: string;
  name: string;
  sort_order: number;
  parent_id?: string | null;
  created_at: string;
  updated_at: string;
};

/* 注意：使用 type 别名而非 interface，以满足 @supabase/supabase-js GenericTable 的 Record<string, unknown> 约束 */
export type MediaRow = {
  id: string;
  storage_path: string;
  thumb_path: string;
  width: number | null;
  height: number | null;
  mime_type: string;
  size_bytes: number | null;
  exif_stripped: boolean;
  alt_text: string | null;
  folder_id: string | null;
  created_at: string;
  updated_at: string;
};

export type TripRow = {
  id: string;
  title: string;
  slug: string;
  start_date: string | null;
  end_date: string | null;
  description: string | null;
  cover_media_id: string | null;
  status: TripStatus;
  created_at: string;
  updated_at: string;
};

export type LocationRow = {
  id: string;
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
  created_at: string;
  updated_at: string;
};

export type TripStopRow = {
  id: string;
  trip_id: string;
  location_id: string;
  stop_order: number;
  arrival_date: string | null;
  notes: string | null;
};

export type JournalRow = {
  id: string;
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
  flashback_config: Json;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type JournalLocationRow = {
  journal_id: string;
  location_id: string;
  is_primary: boolean;
  sort_order: number;
};

export type JournalBlockRow = {
  id: string;
  journal_id: string;
  sort_order: number;
  block_type: JournalBlockType;
  payload: Json;
  created_at: string;
  updated_at: string;
};

export type JournalCommentRow = {
  id: string;
  journal_id: string;
  user_id: string;
  author_name: string;
  content: string;
  created_at: string;
};

export type MediaLikeRow = {
  media_id: string;
  user_id: string;
  created_at: string;
};

export type PublicJournalViewRow = {
  id: string;
  public_trip_id: string | null;
  title: string;
  slug: string;
  subtitle: string | null;
  excerpt: string | null;
  travel_date: string;
  node_type: JournalNodeType;
  cover_media_id: string | null;
  author_display_mode: AuthorDisplayMode;
  display_author_label: string | null;
  flashback_config: Json;
  published_at: string | null;
};

export type LocationMapCardViewRow = {
  id: string;
  slug: string;
  name: string;
  country: string;
  region: string | null;
  province?: string | null;
  city?: string | null;
  lng: number;
  lat: number;
  stamp_code: string | null;
  description: string | null;
  published_journal_count: number;
  has_special_journal: boolean;
  resolved_thumb_path: string | null;
  resolved_storage_path: string | null;
};

export type DeleteMediaCheckedResult = {
  deleted_id: string;
  storage_path: string;
  thumb_path: string;
};

export type Database = {
  public: {
    Tables: {
      journal_comments: {
        Row: JournalCommentRow;
        Insert: Partial<JournalCommentRow> &
          Pick<JournalCommentRow, 'journal_id' | 'user_id' | 'author_name' | 'content'>;
        Update: Partial<JournalCommentRow>;
        Relationships: [];
      };
      media_likes: {
        Row: MediaLikeRow;
        Insert: Partial<MediaLikeRow> & Pick<MediaLikeRow, 'media_id' | 'user_id'>;
        Update: Partial<MediaLikeRow>;
        Relationships: [];
      };
      media_folders: {
        Row: MediaFolderRow;
        Insert: Partial<MediaFolderRow> & Pick<MediaFolderRow, 'name'>;
        Update: Partial<MediaFolderRow>;
        Relationships: [];
      };
      media: {
        Row: MediaRow;
        Insert: Partial<MediaRow> & Pick<MediaRow, 'storage_path' | 'thumb_path' | 'mime_type'>;
        Update: Partial<MediaRow>;
        Relationships: [];
      };
      trips: {
        Row: TripRow;
        Insert: Partial<TripRow> & Pick<TripRow, 'title' | 'slug'>;
        Update: Partial<TripRow>;
        Relationships: [];
      };
      locations: {
        Row: LocationRow;
        Insert: Partial<LocationRow> & Pick<LocationRow, 'name' | 'slug' | 'country' | 'lng' | 'lat'>;
        Update: Partial<LocationRow>;
        Relationships: [];
      };
      trip_stops: {
        Row: TripStopRow;
        Insert: Partial<TripStopRow> & Pick<TripStopRow, 'trip_id' | 'location_id' | 'stop_order'>;
        Update: Partial<TripStopRow>;
        Relationships: [];
      };
      journals: {
        Row: JournalRow;
        Insert: Partial<JournalRow> & Pick<JournalRow, 'title' | 'slug' | 'travel_date'>;
        Update: Partial<JournalRow>;
        Relationships: [];
      };
      journal_locations: {
        Row: JournalLocationRow;
        Insert: JournalLocationRow;
        Update: Partial<JournalLocationRow>;
        Relationships: [];
      };
      journal_blocks: {
        Row: JournalBlockRow;
        Insert: Partial<JournalBlockRow> &
          Pick<JournalBlockRow, 'journal_id' | 'sort_order' | 'block_type' | 'payload'>;
        Update: Partial<JournalBlockRow>;
        Relationships: [];
      };
    };
    Views: {
      public_journals: {
        Row: PublicJournalViewRow;
        Relationships: [];
      };
      location_map_cards: {
        Row: LocationMapCardViewRow;
        Relationships: [];
      };
    };
    Functions: {
      is_current_user_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      admin_delete_media_checked: {
        Args: { p_media_id: string };
        Returns: DeleteMediaCheckedResult[];
      };
      admin_reorder_journal_blocks: {
        Args: { p_journal_id: string; p_ordered_block_ids: string[] };
        Returns: undefined;
      };
      admin_reorder_trip_stops: {
        Args: { p_trip_id: string; p_ordered_stop_ids: string[] };
        Returns: undefined;
      };
    };
    Enums: Record<PropertyKey, never>;
    CompositeTypes: Record<PropertyKey, never>;
  };
};
