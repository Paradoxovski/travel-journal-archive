import type { LocationMapCard, TripWithStops } from '../../types/domain';
import type { PublicArchiveRepository } from './publicArchiveRepository';

const FALLBACK_COVER_URL = '/fallback-cover.svg';

/** 生成极轻量自绘旅行主题 SVG Data URI，确保阶段 0 零外链失败、零大体积图片入仓 */
function createThemePosterDataUri(
  title: string,
  subtitle: string,
  topColor: string,
  bottomColor: string,
  accentColor: string
): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 160" width="240" height="160">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${topColor}"/>
        <stop offset="100%" stop-color="${bottomColor}"/>
      </linearGradient>
    </defs>
    <rect width="240" height="160" fill="url(#g)"/>
    <circle cx="186" cy="40" r="24" fill="${accentColor}" fill-opacity="0.34"/>
    <path d="M0 116 Q56 80 118 108 T240 94 L240 160 L0 160 Z" fill="#171412" fill-opacity="0.28"/>
    <path d="M0 132 Q76 104 148 126 T240 118 L240 160 L0 160 Z" fill="#171412" fill-opacity="0.42"/>
    <text x="16" y="132" font-family="Georgia, 'Songti SC', serif" font-size="18" font-weight="700" fill="#faf6ee" letter-spacing="1">${title}</text>
    <text x="16" y="149" font-family="sans-serif" font-size="9" fill="#faf6ee" fill-opacity="0.78" letter-spacing="1.6">${subtitle}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

interface RawMockMedia {
  id: string;
  thumbUrl: string;
  storageUrl: string;
}

interface RawMockTrip {
  id: string;
  slug: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  description: string | null;
  status: 'draft' | 'published';
}

interface RawMockLocation {
  id: string;
  slug: string;
  name: string;
  country: string;
  region: string | null;
  lng: number;
  lat: number;
  stampCode: string | null;
  description: string | null;
  coverMediaId: string | null;
}

interface RawMockTripStop {
  id: string;
  tripId: string;
  locationId: string;
  stopOrder: number;
}

interface RawMockJournal {
  id: string;
  tripId: string | null;
  title: string;
  travelDate: string;
  publishedAt: string | null;
  nodeType: 'normal' | 'special';
  status: 'draft' | 'published' | 'archived';
  coverMediaId: string | null;
}

interface RawMockJournalLocation {
  journalId: string;
  locationId: string;
  isPrimary: boolean;
  sortOrder: number;
}

const MOCK_MEDIA: RawMockMedia[] = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    thumbUrl: createThemePosterDataUri('京都', 'KYOTO · AUTUMN', '#8c3f34', '#2d1e21', '#f0b429'),
    storageUrl: createThemePosterDataUri('京都', 'KYOTO · AUTUMN', '#8c3f34', '#2d1e21', '#f0b429'),
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    thumbUrl: createThemePosterDataUri('箱根', 'HAKONE · MIST', '#3d5d5a', '#1b282b', '#d9cbb3'),
    storageUrl: createThemePosterDataUri('箱根', 'HAKONE · MIST', '#3d5d5a', '#1b282b', '#d9cbb3'),
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    thumbUrl: createThemePosterDataUri('东京', 'TOKYO · TRAM', '#344666', '#161b29', '#e06247'),
    storageUrl: createThemePosterDataUri('东京', 'TOKYO · TRAM', '#344666', '#161b29', '#e06247'),
  },
  {
    id: '30000000-0000-4000-8000-000000000004',
    thumbUrl: createThemePosterDataUri('冰岛', 'REYKJAVIK · SUN', '#2e4e6e', '#101d2e', '#f5d487'),
    storageUrl: createThemePosterDataUri('冰岛', 'REYKJAVIK · SUN', '#2e4e6e', '#101d2e', '#f5d487'),
  },
  {
    id: '30000000-0000-4000-8000-000000000005',
    thumbUrl: createThemePosterDataUri('塞维利亚', 'SEVILLE · APRIL', '#b56c3d', '#4c2c21', '#f6d899'),
    storageUrl: createThemePosterDataUri('塞维利亚', 'SEVILLE · APRIL', '#b56c3d', '#4c2c21', '#f6d899'),
  },
];

const MOCK_TRIPS: RawMockTrip[] = [
  {
    id: '11111111-1111-4111-8111-111111111101',
    slug: 'japan-2025',
    title: '日本秋行 2025',
    startDate: '2025-10-13',
    endDate: '2025-10-20',
    description: '从东京神保町出发，经箱根山雾与奈良途经点一路向西抵达京都东山与鸭川。',
    status: 'published',
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    slug: 'europe-2025',
    title: '欧洲与冰岛 2025',
    startDate: '2025-04-14',
    endDate: '2025-06-25',
    description: '从南欧安达卢西亚的苦橙花庭院，跨越纬度直到北大西洋的冰岛午夜阳光。',
    status: 'published',
  },
];

const MOCK_LOCATIONS: RawMockLocation[] = [
  {
    id: '22222222-2222-4222-8222-222222222201',
    slug: 'kyoto',
    name: '京都',
    country: '日本',
    region: '关西',
    lng: 135.75385,
    lat: 35.02107,
    stampCode: 'KYOTO',
    description: '古寺青苔、东山暮雨与鸭川清晨交织。收录 2 篇手记（含 1 篇特殊记忆）。',
    coverMediaId: '30000000-0000-4000-8000-000000000001',
  },
  {
    id: '22222222-2222-4222-8222-222222222202',
    slug: 'hakone',
    name: '箱根',
    country: '日本',
    region: '神奈川',
    lng: 139.026,
    lat: 35.1894,
    stampCode: 'HAKONE',
    description: '环山登山电车与芦之湖晨雾交错的山谷驿站。',
    coverMediaId: '30000000-0000-4000-8000-000000000002',
  },
  {
    id: '22222222-2222-4222-8222-222222222203',
    slug: 'tokyo',
    name: '东京',
    country: '日本',
    region: '关东',
    lng: 139.69171,
    lat: 35.6895,
    stampCode: 'TOKYO',
    // 刻意留空以验证「地点封面 → 最新有封面的已发布手记」回退规则
    description: '日本秋行 2025 的起点，未单独设置封面，自动回退至最新已发布手记封面。',
    coverMediaId: null,
  },
  {
    id: '22222222-2222-4222-8222-222222222204',
    slug: 'reykjavik',
    name: '雷克雅未克',
    country: '冰岛',
    region: '北大西洋',
    lng: -21.89541,
    lat: 64.13548,
    stampCode: 'ICELAND',
    description: '高纬度北大西洋边缘的静谧港城，六月的午夜阳光在海平面上久久不落。',
    coverMediaId: '30000000-0000-4000-8000-000000000004',
  },
  {
    id: '22222222-2222-4222-8222-222222222205',
    slug: 'seville',
    name: '塞维利亚',
    country: '西班牙',
    region: '安达卢西亚',
    lng: -5.97317,
    lat: 37.38283,
    stampCode: 'SEVILLE',
    description: '白墙、陶土色拱门与四月满城苦橙花香的安达卢西亚古城。',
    coverMediaId: '30000000-0000-4000-8000-000000000005',
  },
  {
    id: '22222222-2222-4222-8222-222222222206',
    slug: 'nara-stop',
    name: '奈良途经点',
    country: '日本',
    region: '关西',
    lng: 135.8048,
    lat: 34.6851,
    stampCode: 'NARA',
    // 无已发布手记但被已发布旅程 trip_stops 引用：用于验证路线完整渲染且不入挂卡
    description: '仅作为已发布旅程的途经站点，尚无已发布手记。',
    coverMediaId: null,
  },
  {
    id: '22222222-2222-4222-8222-222222222207',
    slug: 'draft-osaka',
    name: '大阪草稿点',
    country: '日本',
    region: '关西',
    lng: 135.5023,
    lat: 34.6937,
    stampCode: 'OSAKA',
    // 仅关联草稿手记：用于验证公开挂卡严格过滤
    description: '仅关联草稿手记，不应在公开地球挂卡出现。',
    coverMediaId: null,
  },
];

const MOCK_TRIP_STOPS: RawMockTripStop[] = [
  {
    id: '60000000-0000-4000-8000-000000000001',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222203', // 东京
    stopOrder: 1,
  },
  {
    id: '60000000-0000-4000-8000-000000000002',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222202', // 箱根
    stopOrder: 2,
  },
  {
    id: '60000000-0000-4000-8000-000000000003',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222206', // 奈良途经点（无手记）
    stopOrder: 3,
  },
  {
    id: '60000000-0000-4000-8000-000000000004',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222201', // 京都
    stopOrder: 4,
  },
  {
    id: '60000000-0000-4000-8000-000000000005',
    tripId: '11111111-1111-4111-8111-111111111102',
    locationId: '22222222-2222-4222-8222-222222222205', // 塞维利亚
    stopOrder: 1,
  },
  {
    id: '60000000-0000-4000-8000-000000000006',
    tripId: '11111111-1111-4111-8111-111111111102',
    locationId: '22222222-2222-4222-8222-222222222204', // 雷克雅未克
    stopOrder: 2,
  },
];

const MOCK_JOURNALS: RawMockJournal[] = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    tripId: '11111111-1111-4111-8111-111111111101',
    title: '东山暮雨与红叶庭院',
    travelDate: '2025-10-18',
    publishedAt: '2025-10-22T10:00:00Z',
    nodeType: 'special',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000001',
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    tripId: '11111111-1111-4111-8111-111111111101',
    title: '鸭川清晨的手冲咖啡与旧书摊',
    travelDate: '2025-10-19',
    publishedAt: '2025-10-23T09:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: null,
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    tripId: '11111111-1111-4111-8111-111111111101',
    title: '登山电车与芦之湖山雾',
    travelDate: '2025-10-15',
    publishedAt: '2025-10-21T08:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000002',
  },
  {
    id: '40000000-0000-4000-8000-000000000004',
    tripId: '11111111-1111-4111-8111-111111111101',
    title: '抵达与夜色中的电车窗景',
    travelDate: '2025-10-13',
    publishedAt: '2025-10-20T12:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000003',
  },
  {
    id: '40000000-0000-4000-8000-000000000005',
    tripId: '11111111-1111-4111-8111-111111111102',
    title: '黑沙滩尽头的金色午夜',
    travelDate: '2025-06-22',
    publishedAt: '2025-06-28T16:00:00Z',
    nodeType: 'special',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000004',
  },
  {
    id: '40000000-0000-4000-8000-000000000006',
    tripId: '11111111-1111-4111-8111-111111111102',
    title: '四月苦橙花香中的白色庭院',
    travelDate: '2025-04-14',
    publishedAt: '2025-04-20T14:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000005',
  },
  {
    id: '40000000-0000-4000-8000-000000000007',
    tripId: '11111111-1111-4111-8111-111111111101',
    title: '大阪雨夜草稿（未发布）',
    travelDate: '2025-10-17',
    publishedAt: null,
    nodeType: 'normal',
    status: 'draft',
    coverMediaId: null,
  },
];

const MOCK_JOURNAL_LOCATIONS: RawMockJournalLocation[] = [
  {
    journalId: '40000000-0000-4000-8000-000000000001',
    locationId: '22222222-2222-4222-8222-222222222201',
    isPrimary: true,
    sortOrder: 0,
  },
  {
    journalId: '40000000-0000-4000-8000-000000000002',
    locationId: '22222222-2222-4222-8222-222222222201',
    isPrimary: true,
    sortOrder: 0,
  },
  {
    journalId: '40000000-0000-4000-8000-000000000003',
    locationId: '22222222-2222-4222-8222-222222222202',
    isPrimary: true,
    sortOrder: 0,
  },
  {
    journalId: '40000000-0000-4000-8000-000000000004',
    locationId: '22222222-2222-4222-8222-222222222203',
    isPrimary: true,
    sortOrder: 0,
  },
  {
    journalId: '40000000-0000-4000-8000-000000000005',
    locationId: '22222222-2222-4222-8222-222222222204',
    isPrimary: true,
    sortOrder: 0,
  },
  {
    journalId: '40000000-0000-4000-8000-000000000006',
    locationId: '22222222-2222-4222-8222-222222222205',
    isPrimary: true,
    sortOrder: 0,
  },
  {
    journalId: '40000000-0000-4000-8000-000000000007',
    locationId: '22222222-2222-4222-8222-222222222207',
    isPrimary: true,
    sortOrder: 0,
  },
];

function compareJournalsNewestFirst(a: RawMockJournal, b: RawMockJournal): number {
  if (a.travelDate !== b.travelDate) {
    return a.travelDate > b.travelDate ? -1 : 1;
  }
  const pubA = a.publishedAt ?? '';
  const pubB = b.publishedAt ?? '';
  if (pubA !== pubB) {
    return pubA > pubB ? -1 : 1;
  }
  return a.id.localeCompare(b.id);
}

/**
 * 阶段 0 同构本地假数据仓库
 * 严格遵循 public.location_map_cards 聚合与封面回退规则，可在阶段 1 无缝替换为 SupabaseRepository
 */
export class MockArchiveRepository implements PublicArchiveRepository {
  async listPublishedTripsWithStops(): Promise<TripWithStops[]> {
    const locationMap = new Map(MOCK_LOCATIONS.map((loc) => [loc.id, loc]));

    return MOCK_TRIPS.filter((trip) => trip.status === 'published').map((trip) => {
      const stops = MOCK_TRIP_STOPS.filter((stop) => stop.tripId === trip.id)
        .slice()
        .sort((a, b) => a.stopOrder - b.stopOrder)
        .flatMap((stop) => {
          const loc = locationMap.get(stop.locationId);
          if (!loc) {
            return [];
          }
          return [
            {
              id: stop.id,
              tripId: stop.tripId,
              locationId: stop.locationId,
              stopOrder: stop.stopOrder,
              locationName: loc.name,
              lng: loc.lng,
              lat: loc.lat,
            },
          ];
        });

      return {
        id: trip.id,
        slug: trip.slug,
        title: trip.title,
        startDate: trip.startDate,
        endDate: trip.endDate,
        description: trip.description,
        status: 'published' as const,
        stops,
      };
    });
  }

  async listLocationMapCards(tripId?: string | null): Promise<LocationMapCard[]> {
    const mediaMap = new Map(MOCK_MEDIA.map((media) => [media.id, media]));
    const publishedTripIds = new Set(
      MOCK_TRIPS.filter((trip) => trip.status === 'published').map((trip) => trip.id)
    );
    const publishedJournalsById = new Map(
      MOCK_JOURNALS.filter((journal) => journal.status === 'published').map((journal) => [
        journal.id,
        journal,
      ])
    );

    const cards: LocationMapCard[] = [];

    for (const loc of MOCK_LOCATIONS) {
      const linkedJournals = MOCK_JOURNAL_LOCATIONS.filter(
        (rel) => rel.locationId === loc.id
      )
        .map((rel) => publishedJournalsById.get(rel.journalId))
        .filter((journal): journal is RawMockJournal => journal !== undefined);

      // 与 public.location_map_cards 严格一致：无已发布手记的地点绝不显示为挂卡
      if (linkedJournals.length === 0) {
        continue;
      }

      const uniqueTripIds = Array.from(
        new Set(
          linkedJournals
            .map((journal) => journal.tripId)
            .filter(
              (id): id is string => id !== null && publishedTripIds.has(id)
            )
        )
      );

      if (tripId && !uniqueTripIds.includes(tripId)) {
        continue;
      }

      // 封面回退链：地点自定义封面 → 最新有有效封面的已发布手记 → 档案馆默认占位图
      const locationCover = loc.coverMediaId ? mediaMap.get(loc.coverMediaId) : undefined;
      const latestJournalWithCover = linkedJournals
        .filter((journal) => journal.coverMediaId !== null && mediaMap.has(journal.coverMediaId))
        .slice()
        .sort(compareJournalsNewestFirst)[0];
      const fallbackJournalCover =
        latestJournalWithCover && latestJournalWithCover.coverMediaId
          ? mediaMap.get(latestJournalWithCover.coverMediaId)
          : undefined;

      const resolvedThumbUrl =
        locationCover?.thumbUrl ?? fallbackJournalCover?.thumbUrl ?? FALLBACK_COVER_URL;
      const resolvedStorageUrl =
        locationCover?.storageUrl ??
        fallbackJournalCover?.storageUrl ??
        FALLBACK_COVER_URL;

      cards.push({
        id: loc.id,
        slug: loc.slug,
        name: loc.name,
        country: loc.country,
        region: loc.region,
        lng: loc.lng,
        lat: loc.lat,
        stampCode: loc.stampCode,
        description: loc.description,
        publishedJournalCount: linkedJournals.length,
        hasSpecialJournal: linkedJournals.some(
          (journal) => journal.nodeType === 'special'
        ),
        resolvedThumbUrl,
        resolvedStorageUrl,
        tripIds: uniqueTripIds,
      });
    }

    return cards;
  }
}

export const mockArchiveRepository: PublicArchiveRepository =
  new MockArchiveRepository();
