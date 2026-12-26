import type { FlashbackConfig, JournalBlock } from '../../types/blocks';
import type {
  AuthorDisplayMode,
  LocationMapCard,
  PublicGalleryPhoto,
  PublicJournalDetail,
  PublicJournalLocationLink,
  PublicJournalQuote,
  PublicJournalSearchItem,
  PublicJournalSearchLocation,
  PublicJournalSummary,
  TripWithStops,
} from '../../types/domain';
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
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 213" width="320" height="213">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${topColor}"/>
        <stop offset="100%" stop-color="${bottomColor}"/>
      </linearGradient>
    </defs>
    <rect width="320" height="213" fill="url(#g)"/>
    <circle cx="248" cy="54" r="32" fill="${accentColor}" fill-opacity="0.34"/>
    <path d="M0 154 Q76 106 158 142 T320 124 L320 213 L0 213 Z" fill="#171412" fill-opacity="0.28"/>
    <path d="M0 176 Q102 138 198 168 T320 156 L320 213 L0 213 Z" fill="#171412" fill-opacity="0.42"/>
    <text x="22" y="175" font-family="Georgia, 'Songti SC', serif" font-size="24" font-weight="700" fill="#faf6ee" letter-spacing="1.2">${title}</text>
    <text x="22" y="198" font-family="sans-serif" font-size="11" fill="#faf6ee" fill-opacity="0.8" letter-spacing="2">${subtitle}</text>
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
  province?: string | null;
  city?: string | null;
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

type RawMockBlockInput =
  | { blockType: 'heading'; level: 2 | 3; text: string }
  | { blockType: 'text'; content: string }
  | { blockType: 'image'; mediaId: string; caption?: string }
  | {
      blockType: 'dual_image';
      items: [{ mediaId: string; caption?: string }, { mediaId: string; caption?: string }];
    };

interface RawMockJournal {
  id: string;
  tripId: string | null;
  slug: string;
  title: string;
  subtitle: string | null;
  excerpt: string | null;
  travelDate: string;
  publishedAt: string | null;
  nodeType: 'normal' | 'special';
  status: 'draft' | 'published' | 'archived';
  coverMediaId: string | null;
  authorName: string | null;
  authorNickname: string | null;
  authorDisplayMode: AuthorDisplayMode;
  flashbackConfig: {
    defaultPreset?: 'slow' | 'cinema' | 'fast';
    items?: Array<{
      mediaId: string;
      caption?: string;
      zoom?: number;
      focusX?: number;
      focusY?: number;
    }>;
  };
  blocks: RawMockBlockInput[];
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
    description: '古寺青苔、东山暮雨与鸭川清晨交织。本档案收录 2 篇不同视角与记忆类型的已发布手记。',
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
    description: '环山登山电车与芦之湖晨雾交错的山谷驿站，放大至 Z9 以上可查看山地路网。',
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
    description: '日本秋行 2025 的起点。未单独设置封面，自动回退至最新已发布手记封面。',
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
    description: '仅关联草稿手记，不应在公开地球挂卡出现。',
    coverMediaId: null,
  },
];

const MOCK_TRIP_STOPS: RawMockTripStop[] = [
  {
    id: '60000000-0000-4000-8000-000000000001',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222203',
    stopOrder: 1,
  },
  {
    id: '60000000-0000-4000-8000-000000000002',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222202',
    stopOrder: 2,
  },
  {
    id: '60000000-0000-4000-8000-000000000003',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222206',
    stopOrder: 3,
  },
  {
    id: '60000000-0000-4000-8000-000000000004',
    tripId: '11111111-1111-4111-8111-111111111101',
    locationId: '22222222-2222-4222-8222-222222222201',
    stopOrder: 4,
  },
  {
    id: '60000000-0000-4000-8000-000000000005',
    tripId: '11111111-1111-4111-8111-111111111102',
    locationId: '22222222-2222-4222-8222-222222222205',
    stopOrder: 1,
  },
  {
    id: '60000000-0000-4000-8000-000000000006',
    tripId: '11111111-1111-4111-8111-111111111102',
    locationId: '22222222-2222-4222-8222-222222222204',
    stopOrder: 2,
  },
];

const MOCK_JOURNALS: RawMockJournal[] = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    tripId: '11111111-1111-4111-8111-111111111101',
    slug: 'kyoto-autumn-rain',
    title: '东山暮雨与红叶庭院',
    subtitle: '在岚山晨雾、古寺青苔与傍晚落雨的石板小巷之间，时间慢了半拍。',
    excerpt: '推开南禅寺偏院的木门时，午后斜阳正落在厚厚的青苔上。傍晚下起细雨，石板路映着暖黄纸灯笼。',
    travelDate: '2025-10-18',
    publishedAt: '2025-10-22T10:00:00Z',
    nodeType: 'special',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000001',
    authorName: '林深',
    authorNickname: null,
    authorDisplayMode: 'name',
    flashbackConfig: {
      defaultPreset: 'cinema',
      items: [
        { mediaId: '30000000-0000-4000-8000-000000000002', caption: '01 · 岚山清晨薄雾' },
        { mediaId: '30000000-0000-4000-8000-000000000001', caption: '02 · 午后庭院红叶' },
      ],
    },
    blocks: [
      { blockType: 'heading', level: 2, text: '一、午后南禅寺偏院的斜阳' },
      {
        blockType: 'image',
        mediaId: '30000000-0000-4000-8000-000000000001',
        caption: '午后三点半的庭院木廊，光线穿过红枫落在青苔与石灯笼之间。',
      },
      {
        blockType: 'text',
        content:
          '从 3D 地球进入本页前，系统已保存完整的 MapBrowsingSnapshot（含相机视角、投影、图层开关、自转状态、旅程筛选与地点抽屉展开态）。点击左上角「返回地图」将直接还原刚才的浏览现场。',
      },
      {
        blockType: 'dual_image',
        items: [
          { mediaId: '30000000-0000-4000-8000-000000000002', caption: '清晨山雾中的林间步道' },
          { mediaId: '30000000-0000-4000-8000-000000000003', caption: '暮色亮起的街角电车' },
        ],
      },
    ],
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    tripId: '11111111-1111-4111-8111-111111111101',
    slug: 'kyoto-kamogawa-coffee',
    title: '鸭川清晨的手冲咖啡与旧书摊',
    subtitle: '同一地点的普通手记：验证「一地多篇」列表排序与不同署名模式。',
    excerpt: '雨停后的第二天一早，沿着鸭川堤岸散步去买了浅烘手冲，在河边石阶上翻完半本旧文库本。',
    travelDate: '2025-10-19',
    publishedAt: '2025-10-23T09:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: null,
    authorName: null,
    authorNickname: null,
    authorDisplayMode: 'anonymous',
    flashbackConfig: {},
    blocks: [
      { blockType: 'heading', level: 2, text: '雨后放晴的鸭川河岸' },
      {
        blockType: 'text',
        content:
          '这篇手记与《东山暮雨与红叶庭院》同属「京都」地点，node_type 为 normal，按旅行日期倒序排在地点档案抽屉手记列表的首位。',
      },
    ],
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    tripId: '11111111-1111-4111-8111-111111111101',
    slug: 'hakone-mountain-mist',
    title: '登山电车与芦之湖山雾',
    subtitle: '普通手记示例：放大至 Z9 以上后浮现箱根山地路网。',
    excerpt: '坐着缓缓爬坡的箱根登山电车穿过林间，山谷里的雾气时聚时散，红色鸟居若隐若现。',
    travelDate: '2025-10-15',
    publishedAt: '2025-10-21T08:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000002',
    authorName: null,
    authorNickname: '山间雾客',
    authorDisplayMode: 'nickname',
    flashbackConfig: {},
    blocks: [
      {
        blockType: 'image',
        mediaId: '30000000-0000-4000-8000-000000000002',
        caption: '林间晨雾慢慢散开，山道安静得只听得见风声。',
      },
      {
        blockType: 'text',
        content: '在远景地球上，日本三处相邻地点聚合成一张标注「3 处」的立体叠卡；放大后散开为各自独立的地点档案。',
      },
    ],
  },
  {
    id: '40000000-0000-4000-8000-000000000004',
    tripId: '11111111-1111-4111-8111-111111111101',
    slug: 'tokyo-night-tram',
    title: '抵达与夜色中的电车窗景',
    subtitle: '日本秋行 2025 起点，由 trip_stops 顺序与箱根、京都相连。',
    excerpt: '落地已是黄昏，把行李寄存在车站后，沿着神保町的旧书街慢慢走到天黑。',
    travelDate: '2025-10-13',
    publishedAt: '2025-10-20T12:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000003',
    authorName: '林深',
    authorNickname: null,
    authorDisplayMode: 'name',
    flashbackConfig: {},
    blocks: [
      {
        blockType: 'image',
        mediaId: '30000000-0000-4000-8000-000000000003',
        caption: '入夜后暖色灯光亮起的街巷，是整趟旅程的序章。',
      },
      {
        blockType: 'text',
        content: '东京地点本身未设置封面，地图挂卡与档案抽屉自动回退使用本篇已发布手记的封面图。',
      },
    ],
  },
  {
    id: '40000000-0000-4000-8000-000000000005',
    tripId: '11111111-1111-4111-8111-111111111102',
    slug: 'iceland-midnight-sun',
    title: '黑沙滩尽头的金色午夜',
    subtitle: '北大西洋的风卷着海雾掠过玄武岩柱，太阳在海平线上久久不落。',
    excerpt: '六月的冰岛几乎没有黑夜，金色余晖在海面上停留了整整三个小时。',
    travelDate: '2025-06-22',
    publishedAt: '2025-06-28T16:00:00Z',
    nodeType: 'special',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000004',
    authorName: '陆川',
    authorNickname: null,
    authorDisplayMode: 'name',
    flashbackConfig: {
      defaultPreset: 'cinema',
      items: [{ mediaId: '30000000-0000-4000-8000-000000000004', caption: '午夜金色海平线' }],
    },
    blocks: [
      {
        blockType: 'image',
        mediaId: '30000000-0000-4000-8000-000000000004',
        caption: '午夜十一点半的海平线，玄武岩与浪花泛着柔和的金色。',
      },
      {
        blockType: 'text',
        content: '在 3D 球体视角下，高纬度的冰岛不再像墨卡托平面图那样被夸张拉大，能真实看到它悬在北大西洋的地理姿态。',
      },
    ],
  },
  {
    id: '40000000-0000-4000-8000-000000000006',
    tripId: '11111111-1111-4111-8111-111111111102',
    slug: 'seville-orange-courtyard',
    title: '四月苦橙花香中的白色庭院',
    subtitle: '阳光穿过陶土拱廊，午后的院子里只剩下喷泉水声。',
    excerpt: '沿着安达卢西亚的窄巷拐进一扇木门，空气里满是清冽的橙花香气。',
    travelDate: '2025-04-14',
    publishedAt: '2025-04-20T14:00:00Z',
    nodeType: 'normal',
    status: 'published',
    coverMediaId: '30000000-0000-4000-8000-000000000005',
    authorName: '苏岚',
    authorNickname: null,
    authorDisplayMode: 'hidden',
    flashbackConfig: {},
    blocks: [
      {
        blockType: 'image',
        mediaId: '30000000-0000-4000-8000-000000000005',
        caption: '陶土色外墙与午后树影落在石砖地面。',
      },
      {
        blockType: 'text',
        content: '本篇采用 hidden 署名模式，验证页面署名按 author_display_mode 展示的规则。',
      },
    ],
  },
  {
    id: '40000000-0000-4000-8000-000000000007',
    tripId: '11111111-1111-4111-8111-111111111101',
    slug: 'osaka-rain-draft',
    title: '大阪雨夜草稿（未发布）',
    subtitle: null,
    excerpt: null,
    travelDate: '2025-10-17',
    publishedAt: null,
    nodeType: 'normal',
    status: 'draft',
    coverMediaId: null,
    authorName: null,
    authorNickname: null,
    authorDisplayMode: 'hidden',
    flashbackConfig: {},
    blocks: [],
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

function resolveDisplayAuthorLabel(journal: RawMockJournal): string | null {
  switch (journal.authorDisplayMode) {
    case 'name':
      return journal.authorName;
    case 'nickname':
      return journal.authorNickname;
    case 'anonymous':
      return '匿名旅人';
    case 'hidden':
      return null;
  }
}

function toJournalSummary(
  journal: RawMockJournal,
  mediaMap: Map<string, RawMockMedia>,
  publishedTripIds: Set<string>
): PublicJournalSummary {
  const cover = journal.coverMediaId ? mediaMap.get(journal.coverMediaId) : undefined;
  return {
    id: journal.id,
    publicTripId:
      journal.tripId && publishedTripIds.has(journal.tripId)
        ? journal.tripId
        : null,
    slug: journal.slug,
    title: journal.title,
    subtitle: journal.subtitle,
    excerpt: journal.excerpt,
    travelDate: journal.travelDate,
    publishedAt: journal.publishedAt,
    nodeType: journal.nodeType,
    coverThumbUrl: cover?.thumbUrl ?? FALLBACK_COVER_URL,
    authorDisplayMode: journal.authorDisplayMode,
    displayAuthorLabel: resolveDisplayAuthorLabel(journal),
  };
}

/**
 * 阶段 0 同构本地假数据仓库
 * 严格遵循 public.location_map_cards / public.public_journals 聚合与封面回退规则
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
        province: loc.province ?? null,
        city: loc.city ?? null,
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

  async listPublishedJournalsByLocation(
    locationId: string
  ): Promise<PublicJournalSummary[]> {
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

    return MOCK_JOURNAL_LOCATIONS.filter((rel) => rel.locationId === locationId)
      .map((rel) => publishedJournalsById.get(rel.journalId))
      .filter((journal): journal is RawMockJournal => journal !== undefined)
      .slice()
      .sort(compareJournalsNewestFirst)
      .map((journal) => toJournalSummary(journal, mediaMap, publishedTripIds));
  }

  async listAllPublishedJournals(): Promise<PublicJournalSearchItem[]> {
    const mediaMap = new Map(MOCK_MEDIA.map((media) => [media.id, media]));
    const locationMap = new Map(MOCK_LOCATIONS.map((loc) => [loc.id, loc]));
    const publishedTripsById = new Map(
      MOCK_TRIPS.filter((trip) => trip.status === 'published').map((trip) => [
        trip.id,
        trip,
      ])
    );
    const publishedTripIds = new Set(publishedTripsById.keys());

    return MOCK_JOURNALS.filter((journal) => journal.status === 'published')
      .slice()
      .sort(compareJournalsNewestFirst)
      .map((journal) => {
        const summary = toJournalSummary(journal, mediaMap, publishedTripIds);
        const locations: PublicJournalSearchLocation[] = MOCK_JOURNAL_LOCATIONS.filter(
          (rel) => rel.journalId === journal.id
        )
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
          .flatMap((rel) => {
            const loc = locationMap.get(rel.locationId);
            if (!loc) {
              return [];
            }
            return [
              {
                locationId: loc.id,
                name: loc.name,
                country: loc.country,
                region: loc.region,
              },
            ];
          });

        const hasFlashbackItems = Boolean(
          journal.flashbackConfig.items && journal.flashbackConfig.items.length > 0
        );

        return {
          ...summary,
          tripTitle: summary.publicTripId
            ? (publishedTripsById.get(summary.publicTripId)?.title ?? null)
            : null,
          locations,
          hasFlashbackItems,
        };
      });
  }

  async listPublishedJournalQuotes(): Promise<PublicJournalQuote[]> {
    const result: PublicJournalQuote[] = [];
    for (const journal of MOCK_JOURNALS.filter(
      (item) => item.status === 'published'
    ).sort(compareJournalsNewestFirst)) {
      for (const block of journal.blocks) {
        if (block.blockType !== 'text') {
          continue;
        }
        const text = block.content.trim();
        if (!text) {
          continue;
        }
        result.push({
          journalId: journal.id,
          journalSlug: journal.slug,
          journalTitle: journal.title,
          text,
        });
      }
    }
    return result;
  }

  async getPublishedJournalBySlug(
    slug: string
  ): Promise<PublicJournalDetail | null> {
    const journal = MOCK_JOURNALS.find(
      (item) => item.slug === slug && item.status === 'published'
    );
    if (!journal) {
      return null;
    }

    const mediaMap = new Map(MOCK_MEDIA.map((media) => [media.id, media]));
    const locationMap = new Map(MOCK_LOCATIONS.map((loc) => [loc.id, loc]));
    const publishedTripsById = new Map(
      MOCK_TRIPS.filter((trip) => trip.status === 'published').map((trip) => [
        trip.id,
        trip,
      ])
    );
    const publishedTripIds = new Set(publishedTripsById.keys());
    const summary = toJournalSummary(journal, mediaMap, publishedTripIds);
    const cover = journal.coverMediaId ? mediaMap.get(journal.coverMediaId) : undefined;
    const trip = summary.publicTripId
      ? publishedTripsById.get(summary.publicTripId)
      : undefined;

    const locations: PublicJournalLocationLink[] = MOCK_JOURNAL_LOCATIONS.filter(
      (rel) => rel.journalId === journal.id
    )
      .flatMap((rel) => {
        const loc = locationMap.get(rel.locationId);
        if (!loc) {
          return [];
        }
        return [
          {
            locationId: loc.id,
            slug: loc.slug,
            name: loc.name,
            country: loc.country,
            stampCode: loc.stampCode,
            isPrimary: rel.isPrimary,
            sortOrder: rel.sortOrder,
          },
        ];
      })
      .sort((a, b) => {
        if (a.isPrimary !== b.isPrimary) {
          return a.isPrimary ? -1 : 1;
        }
        if (a.sortOrder !== b.sortOrder) {
          return a.sortOrder - b.sortOrder;
        }
        return a.locationId.localeCompare(b.locationId);
      });

    const blocks: JournalBlock[] = journal.blocks.map((block, index) => {
      const id = `${journal.id}-block-${index + 1}`;
      const sortOrder = index + 1;
      switch (block.blockType) {
        case 'heading':
          return {
            id,
            sortOrder,
            blockType: 'heading',
            payload: { level: block.level, text: block.text },
          };
        case 'text':
          return {
            id,
            sortOrder,
            blockType: 'text',
            payload: { content: block.content },
          };
        case 'image':
          return {
            id,
            sortOrder,
            blockType: 'image',
            payload: {
              mediaId: block.mediaId,
              url: mediaMap.get(block.mediaId)?.storageUrl ?? FALLBACK_COVER_URL,
              caption: block.caption,
            },
          };
        case 'dual_image':
          return {
            id,
            sortOrder,
            blockType: 'dual_image',
            payload: {
              items: [
                {
                  mediaId: block.items[0].mediaId,
                  url:
                    mediaMap.get(block.items[0].mediaId)?.storageUrl ??
                    FALLBACK_COVER_URL,
                  caption: block.items[0].caption,
                },
                {
                  mediaId: block.items[1].mediaId,
                  url:
                    mediaMap.get(block.items[1].mediaId)?.storageUrl ??
                    FALLBACK_COVER_URL,
                  caption: block.items[1].caption,
                },
              ],
            },
          };
      }
    });

    const flashbackConfig: FlashbackConfig = {
      defaultPreset: journal.flashbackConfig.defaultPreset,
      items: journal.flashbackConfig.items?.map((item) => ({
        mediaId: item.mediaId,
        url: mediaMap.get(item.mediaId)?.storageUrl ?? FALLBACK_COVER_URL,
        caption: item.caption,
        zoom: item.zoom,
        focusX: item.focusX,
        focusY: item.focusY,
      })),
    };

    return {
      ...summary,
      coverStorageUrl: cover?.storageUrl ?? FALLBACK_COVER_URL,
      tripTitle: trip?.title ?? null,
      flashbackConfig,
      locations,
      blocks,
    };
  }

  async listPublicGalleryPhotos(): Promise<PublicGalleryPhoto[]> {
    const mediaMap = new Map(MOCK_MEDIA.map((m) => [m.id, m]));
    const photos: PublicGalleryPhoto[] = [];
    const seen = new Set<string>();

    const publishedJournals = MOCK_JOURNALS.filter((j) => j.status === 'published');
    const push = (entry: PublicGalleryPhoto) => {
      if (!entry.storageUrl || entry.storageUrl.endsWith(FALLBACK_COVER_URL) || seen.has(entry.id)) {
        return;
      }
      seen.add(entry.id);
      photos.push(entry);
    };

    for (const j of publishedJournals) {
      const rel = MOCK_JOURNAL_LOCATIONS.filter((r) => r.journalId === j.id).sort((a, b) =>
        a.isPrimary === b.isPrimary ? a.sortOrder - b.sortOrder : a.isPrimary ? -1 : 1
      )[0];
      const locationId = rel?.locationId ?? null;
      const isSpecial = j.nodeType === 'special';

      if (j.coverMediaId) {
        const media = mediaMap.get(j.coverMediaId);
        if (media) {
          push({
            id: media.id,
            mediaId: media.id,
            storageUrl: media.storageUrl,
            thumbUrl: media.thumbUrl,
            locationId,
            journalSlug: j.slug,
            tripId: j.tripId,
            isSpecial,
          });
        }
      }
      for (const b of j.blocks) {
        if (b.blockType === 'image') {
          const media = mediaMap.get(b.mediaId);
          if (media) {
            push({
              id: media.id,
              mediaId: media.id,
              storageUrl: media.storageUrl,
              thumbUrl: media.thumbUrl,
              locationId,
              journalSlug: j.slug,
              tripId: j.tripId,
              isSpecial,
            });
          }
        } else if (b.blockType === 'dual_image') {
          for (const item of b.items) {
            const media = mediaMap.get(item.mediaId);
            if (media) {
              push({
                id: media.id,
                mediaId: media.id,
                storageUrl: media.storageUrl,
                thumbUrl: media.thumbUrl,
                locationId,
                journalSlug: j.slug,
                tripId: j.tripId,
                isSpecial,
              });
            }
          }
        }
      }
    }

    return photos;
  }
}

export const mockArchiveRepository: PublicArchiveRepository =
  new MockArchiveRepository();
