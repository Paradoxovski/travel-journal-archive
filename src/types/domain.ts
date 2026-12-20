/* 阶段 0 前端领域模型定义（严格对齐 V1.1.1 DATABASE_SCHEMA 与 UUID 契约，不依赖 maplibre-gl） */

/** 公开地图地点挂卡模型（对齐 public.location_map_cards 视图字段） */
export interface LocationMapCard {
  /** locations.id（UUID） */
  id: string;
  slug: string;
  name: string;
  country: string;
  region: string | null;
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
