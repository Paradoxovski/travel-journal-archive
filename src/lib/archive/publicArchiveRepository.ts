import type {
  LocationMapCard,
  PublicGalleryPhoto,
  PublicJournalDetail,
  PublicJournalQuote,
  PublicJournalSearchItem,
  PublicJournalSummary,
  TripWithStops,
} from '../../types/domain';

/**
 * 公开档案馆只读数据访问接口（阶段 0 Mock 与阶段 1+ Supabase 共享契约）
 * UI 与 Map Core 仅依赖本接口及领域模型，不耦合具体数据来源
 */
export interface PublicArchiveRepository {
  /** 读取全部已发布旅程及其按 stop_order ASC 排列的站点坐标 */
  listPublishedTripsWithStops(): Promise<TripWithStops[]>;
  /**
   * 读取公开地图地点挂卡列表（严格只返回拥有 >= 1 篇已发布手记的地点）
   * 传入 tripId 时仅返回关联该已发布旅程的地点挂卡
   */
  listLocationMapCards(tripId?: string | null): Promise<LocationMapCard[]>;
  /** 读取指定地点关联的全部已发布手记（按 travelDate DESC, publishedAt DESC, id ASC 排序） */
  listPublishedJournalsByLocation(
    locationId: string
  ): Promise<PublicJournalSummary[]>;
  /** 读取全部已发布手记摘要及关联地点/旅程（供搜索、时间线与特殊记忆筛选复用） */
  listAllPublishedJournals(): Promise<PublicJournalSearchItem[]>;
  /** 读取全部已发布手记正文的 text 块片段（供封面末行文字轮播，严禁包含草稿/归档） */
  listPublishedJournalQuotes(): Promise<PublicJournalQuote[]>;
  /** 根据 slug 读取单篇已发布手记详情（含关联地点与 4 类正文块） */
  getPublishedJournalBySlug(slug: string): Promise<PublicJournalDetail | null>;
  /** 读取动态旅行画廊使用的全部已发布真实照片（严格按公开关系关联主地点，双重去重） */
  listPublicGalleryPhotos(): Promise<PublicGalleryPhoto[]>;
}
