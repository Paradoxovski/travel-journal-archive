-- ============================================================================
-- 本地开发与测试专用 Seed 数据（绝不作为云端生产迁移执行）
-- 依据：docs/baseline/v1.1.1/ENGINEERING_BREAKDOWN_v1.1.1.md 第 5.2 / 8.2 节
-- 覆盖场景：
--   1. 模拟管理员与普通登录用户（auth.users + private.admin_users）
--   2. 已发布旅程（含无手记途经站点，验证路线完整渲染但不进入 location_map_cards）与草稿旅程
--   3. 地点封面回退（地点自定义封面 / 回退最新已发布手记封面 / 缺省）
--   4. 4 类正文块（heading / text / image / dual_image）与手记级 flashback_config
--   5. 关联草稿旅程的已发布手记（验证 public_trip_id 自动掩蔽为 NULL）
--   6. 直链返回地图三级回退：主地点 / 无主地点仅关联地点 / 无关联地点（全球视角）
--   7. pending 草稿手记与未被任何记录引用的自由媒体（验证删图 RPC）
-- ============================================================================

-- 1. 模拟 Auth 用户（仅本地开发测试）
INSERT INTO auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
VALUES
  (
    '00000000-0000-0000-0000-000000000000',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'authenticated',
    'authenticated',
    'admin-seed@example.com',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
    'authenticated',
    'authenticated',
    'viewer-seed@example.com',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO private.admin_users (user_id, role)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'admin')
ON CONFLICT (user_id) DO NOTHING;

-- 2. 媒体记录（全部使用相对路径，前端由 resolveMediaUrl() 拼接公开 URL）
INSERT INTO public.media (
  id, storage_path, thumb_path, width, height, mime_type, size_bytes, exif_stripped, alt_text
)
VALUES
  ('11111111-1111-4111-8111-111111111001', 'seed/kyoto-cover.webp', 'seed/thumbs/kyoto-cover.webp', 1600, 1067, 'image/webp', 182400, true, '京都东山雨后石板路'),
  ('11111111-1111-4111-8111-111111111002', 'seed/kyoto-alley.webp', 'seed/thumbs/kyoto-alley.webp', 1600, 1067, 'image/webp', 164200, true, '鸭川清晨薄雾'),
  ('11111111-1111-4111-8111-111111111003', 'seed/kyoto-tea.webp',   'seed/thumbs/kyoto-tea.webp',   1200, 1600, 'image/webp', 143000, true, '町家茶室窗影'),
  ('11111111-1111-4111-8111-111111111004', 'seed/tokyo-night.webp', 'seed/thumbs/tokyo-night.webp', 1600, 1067, 'image/webp', 198500, true, '东京神保町书店街'),
  ('11111111-1111-4111-8111-111111111005', 'seed/iceland-bay.webp', 'seed/thumbs/iceland-bay.webp', 1600, 1067, 'image/webp', 210300, true, '雷克雅未克海湾'),
  ('11111111-1111-4111-8111-111111111006', 'seed/trip-autumn.webp', 'seed/thumbs/trip-autumn.webp', 1600, 900,  'image/webp', 175600, true, '日本秋行封面'),
  ('11111111-1111-4111-8111-111111111007', 'seed/unused-free.webp', 'seed/thumbs/unused-free.webp', 800,  600,  'image/webp', 84200,  true, '未引用自由测试图片')
ON CONFLICT (id) DO NOTHING;

-- 3. 旅程（1 条已发布 + 1 条草稿）
INSERT INTO public.trips (
  id, title, slug, start_date, end_date, description, cover_media_id, status
)
VALUES
  (
    '22222222-2222-4222-8222-222222222001',
    '日本秋行 2025',
    'japan-autumn-2025',
    '2025-11-12',
    '2025-11-22',
    '关西到关东的十日红叶与书店手账（含奈良无手记途经站点）',
    '11111111-1111-4111-8111-111111111006',
    'published'
  ),
  (
    '22222222-2222-4222-8222-222222222002',
    '北大西洋冬季草稿',
    'north-atlantic-draft',
    '2025-12-01',
    '2025-12-10',
    '尚未公开的草稿旅程，不得在公开视图与路线中暴露',
    NULL,
    'draft'
  )
ON CONFLICT (id) DO NOTHING;

-- 4. 地点（涵盖自定义封面 / 回退手记封面 / 无手记途经站点 / 草稿独占站点）
INSERT INTO public.locations (
  id, name, slug, country, region, lng, lat, stamp_code, description, cover_media_id
)
VALUES
  (
    '33333333-3333-4333-8333-333333333001',
    '京都',
    'kyoto',
    '日本',
    '关西',
    135.7681,
    35.0116,
    'KYOTO · JP',
    '雨后青苔、鸭川晨风与木质町家的秋日记录。',
    '11111111-1111-4111-8111-111111111001'
  ),
  (
    '33333333-3333-4333-8333-333333333002',
    '奈良途经点',
    'nara-stop',
    '日本',
    '关西',
    135.8048,
    34.6851,
    'NARA · JP',
    '已发布旅程途经站点（无已发布手记，仅渲染轨迹坐标，不生成挂卡）。',
    NULL
  ),
  (
    '33333333-3333-4333-8333-333333333003',
    '东京',
    'tokyo',
    '日本',
    '关东',
    139.6917,
    35.6895,
    'TOKYO · JP',
    '神保町旧书店与夜色电车（无地点封面，回退至最新已发布手记封面）。',
    NULL
  ),
  (
    '33333333-3333-4333-8333-333333333004',
    '雷克雅未克',
    'reykjavik',
    '冰岛',
    '北大西洋',
    -21.9426,
    64.1466,
    'REK · IS',
    '海风与极光边界的海岸手记。',
    '11111111-1111-4111-8111-111111111005'
  ),
  (
    '33333333-3333-4333-8333-333333333005',
    '草稿隐藏岛',
    'hidden-draft-stop',
    '未知',
    '测试区',
    -15.0,
    62.0,
    NULL,
    '仅被草稿旅程引用，匿名与普通登录用户均不可读取。',
    NULL
  )
ON CONFLICT (id) DO NOTHING;

-- 5. 旅程有序站点（含无手记的奈良途经点，以及草稿旅程独占站点）
INSERT INTO public.trip_stops (id, trip_id, location_id, stop_order, arrival_date, notes)
VALUES
  ('66666666-6666-4666-8666-666666666001', '22222222-2222-4222-8222-222222222001', '33333333-3333-4333-8333-333333333001', 1, '2025-11-12', '出发起点京都'),
  ('66666666-6666-4666-8666-666666666002', '22222222-2222-4222-8222-222222222001', '33333333-3333-4333-8333-333333333002', 2, '2025-11-15', '奈良途经站（无手记）'),
  ('66666666-6666-4666-8666-666666666003', '22222222-2222-4222-8222-222222222001', '33333333-3333-4333-8333-333333333003', 3, '2025-11-18', '终点东京'),
  ('66666666-6666-4666-8666-666666666004', '22222222-2222-4222-8222-222222222002', '33333333-3333-4333-8333-333333333005', 1, '2025-12-01', '草稿站点')
ON CONFLICT (id) DO NOTHING;

-- 6. 手记（涵盖特殊手记 / 封面回退 / 关联草稿旅程 / 三级回退各分支 / pending 草稿）
INSERT INTO public.journals (
  id, trip_id, title, slug, subtitle, excerpt, travel_date, node_type, status,
  cover_media_id, author_name, author_nickname, author_display_mode,
  permission_status, flashback_config, published_at
)
VALUES
  (
    '44444444-4444-4444-8444-444444444001',
    '22222222-2222-4222-8222-222222222001',
    '东山暮雨与红叶庭院',
    'kyoto-autumn-rain',
    '细雨打湿三年坂石阶的那一个黄昏',
    '从清水寺外侧绕进静谧小巷，在茶室木窗前听完一整场秋雨。',
    '2025-11-14',
    'special',
    'published',
    '11111111-1111-4111-8111-111111111001',
    '林一',
    '拾光人',
    'name',
    'self',
    '{"default_preset":"cinema","items":[{"media_id":"11111111-1111-4111-8111-111111111001","caption":"雨后石阶"},{"media_id":"11111111-1111-4111-8111-111111111003","caption":"茶室午后"}]}'::jsonb,
    '2025-11-20T10:00:00Z'
  ),
  (
    '44444444-4444-4444-8444-444444444002',
    '22222222-2222-4222-8222-222222222001',
    '鸭川清晨的慢跑与咖啡',
    'kamogawa-morning-walk',
    '天刚亮时的水汽与第一杯手冲',
    '跳石桥上还没有游人，只有白鹭和早起的面包车。',
    '2025-11-13',
    'normal',
    'published',
    '11111111-1111-4111-8111-111111111002',
    '林一',
    '拾光人',
    'nickname',
    'authorized',
    '{}'::jsonb,
    '2025-11-21T08:00:00Z'
  ),
  (
    '44444444-4444-4444-8444-444444444003',
    '22222222-2222-4222-8222-222222222001',
    '神保町夜雨书店巡礼',
    'jinbocho-rainy-night',
    '旧画册与绝版旅行地图的灯火',
    '在地下书店淘到一本 1988 年的铁道时刻表。',
    '2025-11-19',
    'normal',
    'published',
    '11111111-1111-4111-8111-111111111004',
    NULL,
    NULL,
    'anonymous',
    'self',
    '{}'::jsonb,
    '2025-11-22T12:00:00Z'
  ),
  (
    '44444444-4444-4444-8444-444444444004',
    '22222222-2222-4222-8222-222222222002', -- 关联草稿旅程，公开视图须将 public_trip_id 掩蔽为 NULL
    '雷克雅未克海岸初雪',
    'reykjavik-first-snow',
    '无主地点、仅保留普通关联地点（用于直链二级回退测试）',
    '北大西洋边缘吹来冷冽咸风，港湾浮着薄雪。',
    '2025-12-03',
    'normal',
    'published',
    '11111111-1111-4111-8111-111111111005',
    '林一',
    NULL,
    'hidden',
    'self',
    '{}'::jsonb,
    '2025-12-05T09:00:00Z'
  ),
  (
    '44444444-4444-4444-8444-444444444005',
    NULL, -- 无关联地点（用于直链三级回退回全球视角测试）
    '旅途中的候车室随笔',
    'station-notes-global',
    '不绑定任何地点的全局随笔',
    '记录在列车与渡轮间隙写下的零散片段。',
    '2025-11-25',
    'normal',
    'published',
    NULL,
    '林一',
    NULL,
    'name',
    'self',
    '{}'::jsonb,
    '2025-11-26T09:00:00Z'
  ),
  (
    '44444444-4444-4444-8444-444444444006',
    '22222222-2222-4222-8222-222222222001',
    '待审核草稿手记',
    'pending-draft-journal',
    'permission_status 为 pending，禁止发布且不对访客可见',
    '测试 RLS 公开隔离与同表发布约束。',
    '2025-11-28',
    'normal',
    'draft',
    NULL,
    '林二',
    NULL,
    'name',
    'pending',
    '{}'::jsonb,
    NULL
  )
ON CONFLICT (id) DO NOTHING;

-- 7. 手记-地点关联（注意 4004 无 is_primary，4005 无关联地点）
INSERT INTO public.journal_locations (journal_id, location_id, is_primary, sort_order)
VALUES
  ('44444444-4444-4444-8444-444444444001', '33333333-3333-4333-8333-333333333001', true,  0),
  ('44444444-4444-4444-8444-444444444002', '33333333-3333-4333-8333-333333333001', true,  0),
  ('44444444-4444-4444-8444-444444444003', '33333333-3333-4333-8333-333333333003', true,  0),
  ('44444444-4444-4444-8444-444444444004', '33333333-3333-4333-8333-333333333004', false, 1),
  ('44444444-4444-4444-8444-444444444004', '33333333-3333-4333-8333-333333333003', false, 2)
ON CONFLICT (journal_id, location_id) DO NOTHING;

-- 8. 正文块（涵盖全部 4 类 Block：heading / text / image / dual_image）
INSERT INTO public.journal_blocks (id, journal_id, sort_order, block_type, payload)
VALUES
  ('55555555-5555-4555-8555-555555555001', '44444444-4444-4444-8444-444444444001', 1, 'heading',    '{"level":2,"text":"雨落东山的傍晚"}'::jsonb),
  ('55555555-5555-4555-8555-555555555002', '44444444-4444-4444-8444-444444444001', 2, 'text',       '{"content":"午后四点，雨丝忽然密了起来。木廊下的纸灯笼亮起，濡湿的石板路把红叶映成深沉的琥珀色。"}'::jsonb),
  ('55555555-5555-4555-8555-555555555003', '44444444-4444-4444-8444-444444444001', 3, 'image',      '{"media_id":"11111111-1111-4111-8111-111111111001","caption":"雨后石板阶梯","aspect_ratio":"3/2"}'::jsonb),
  ('55555555-5555-4555-8555-555555555004', '44444444-4444-4444-8444-444444444001', 4, 'heading',    '{"level":3,"text":"窗影与晨雾对照"}'::jsonb),
  ('55555555-5555-4555-8555-555555555005', '44444444-4444-4444-8444-444444444001', 5, 'dual_image', '{"items":[{"media_id":"11111111-1111-4111-8111-111111111002","caption":"鸭川清晨"},{"media_id":"11111111-1111-4111-8111-111111111003","caption":"町家茶室"}]}'::jsonb),
  ('55555555-5555-4555-8555-555555555006', '44444444-4444-4444-8444-444444444002', 1, 'text',       '{"content":"沿着鸭川向北走了三公里，微凉的空气里带着烘培面包与咖啡豆的香气。"}'::jsonb),
  ('55555555-5555-4555-8555-555555555007', '44444444-4444-4444-8444-444444444003', 1, 'text',       '{"content":"雨天的神保町很安静，只剩下翻动旧纸页的沙沙声。"}'::jsonb),
  ('55555555-5555-4555-8555-555555555008', '44444444-4444-4444-8444-444444444004', 1, 'text',       '{"content":"这是无主地点的已发布手记，直链返回地图时应聚焦 sort_order 最小的雷克雅未克。"}'::jsonb),
  ('55555555-5555-4555-8555-555555555009', '44444444-4444-4444-8444-444444444005', 1, 'text',       '{"content":"这是无任何关联地点的全局随笔，直链返回地图时应回到全球视角。"}'::jsonb)
ON CONFLICT (id) DO NOTHING;
