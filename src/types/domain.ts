/* 阶段 0 前端领域模型定义（严格对齐 V1.1.1 DATABASE_SCHEMA 与 UUID 契约，不依赖 maplibre-gl） */

import type { FlashbackConfig, JournalBlock } from './blocks';

/** 公开地图地点挂卡模型（对齐 public.location_map_cards 视图字段） */
export interface LocationMapCard {
  /** locations.id（UUID） */
  id: string;
  slug: string;
  name: string;
  country: string;
  region: string | null;
  /** 一级行政区（如中国省/自治区/直辖市/特别行政区、海外州/府/道等，可空） */
  province?: string | null;
  /** 二级行政区 / 城市（如中国地级市/自治州/地区、海外城市，可空） */
  city?: string | null;
  /** WGS-84 经度 */
  lng: number;
  /** WGS-84 纬度 */
  lat: number;
  stampCode: string | null;
  description: string | null;
  /** 该地点关联的已发布手记数量（仅 > 0 的地点才会进入挂卡） */
  publishedJournalCount: number;
  /** 该地点是否包含至少 1 篇 node_type = 'special' 的已发布手记 */
  hasSpecialJournal: boolean;
  /** 按「地点自定义封面 → 最新有封面的已发布手记 → 默认占位图」回退后的缩略图 URL */
  resolvedThumbUrl: string;
  /** 回退后的展示图 URL */
  resolvedStorageUrl: string;
  /** 关联已发布旅程 ID 列表（UUID） */
  tripIds: string[];
}

/** 旅程有序站点坐标模型（对齐 public.trip_stops JOIN public.locations） */
export interface TripStopPoint {
  /** trip_stops.id（UUID） */
  id: string;
  /** trips.id（UUID） */
  tripId: string;
  /** locations.id（UUID） */
  locationId: string;
  stopOrder: number;
  locationName: string;
  lng: number;
  lat: number;
}

/** 已发布旅程及有序站点集合 */
export interface TripWithStops {
  /** trips.id（UUID） */
  id: string;
  slug: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  description: string | null;
  status: 'published';
  stops: TripStopPoint[];
}

/** 手记作者署名展示模式（对齐 journals.author_display_mode） */
export type AuthorDisplayMode = 'name' | 'nickname' | 'anonymous' | 'hidden';

/** 公开手记列表摘要模型（供双区地点档案抽屉下半区渲染） */
export interface PublicJournalSummary {
  /** journals.id（UUID） */
  id: string;
  /** 关联已发布旅程 ID（UUID）；若原旅程为草稿或未归属则为 null */
  publicTripId: string | null;
  slug: string;
  title: string;
  subtitle: string | null;
  excerpt: string | null;
  travelDate: string;
  publishedAt: string | null;
  nodeType: 'normal' | 'special';
  coverThumbUrl: string;
  authorDisplayMode: AuthorDisplayMode;
  displayAuthorLabel: string | null;
}

/** 手记与地点的公开关联元数据（用于直链返回地图三级回退） */
export interface PublicJournalLocationLink {
  locationId: string;
  slug: string;
  name: string;
  country: string;
  stampCode: string | null;
  isPrimary: boolean;
  sortOrder: number;
}

/** 公开手记详情模型（供全屏纸感阅读页渲染） */
export interface PublicJournalDetail extends PublicJournalSummary {
  coverStorageUrl: string;
  tripTitle: string | null;
  flashbackConfig: FlashbackConfig;
  locations: PublicJournalLocationLink[];
  blocks: JournalBlock[];
}

/** 检索与时间线视图使用的手记关联地点简表 */
export interface PublicJournalSearchLocation {
  locationId: string;
  name: string;
  country: string;
  region: string | null;
}

/** 公开手记跨地点检索与时间线项（供主菜单搜索、时间探索与无 WebGL 目录复用） */
export interface PublicJournalSearchItem extends PublicJournalSummary {
  tripTitle: string | null;
  locations: PublicJournalSearchLocation[];
  hasFlashbackItems: boolean;
}

/** 已发布手记正文的纯文本片段（只来自公开的 text 块，供封面文字轮播等轻量场景使用） */
export interface PublicJournalQuote {
  journalId: string;
  journalSlug: string;
  journalTitle: string;
  text: string;
}

/** 动态旅行画廊公开照片项（严格关联真实公开媒体与主地点，绝不伪造坐标） */
export interface PublicGalleryPhoto {
  /** 画廊展示标识，部分回退照片使用带前缀的标识。 */
  id: string;
  /** 对应媒体记录的 UUID；无法确认媒体记录时为 null。 */
  mediaId: string | null;
  storageUrl: string;
  thumbUrl: string;
  /** 真实关联的公开主地点 UUID；无法确认时为 null（仅静赏展示，不触发伪造飞行） */
  locationId: string | null;
  journalSlug: string | null;
  tripId: string | null;
  isSpecial: boolean;
}
