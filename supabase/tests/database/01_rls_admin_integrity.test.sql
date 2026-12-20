-- ============================================================================
-- 44 项 pgTAP 权限与完整性测试（严格对齐 docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 6 节）
-- 运行方式：supabase test db
-- 说明：测试在事务内先清空业务表（ROLLBACK 后完整恢复 seed.sql），保证断言结果完全独立可复现
-- ============================================================================
BEGIN;
SELECT plan(44);

-- 清空 seed 夹具以避免影响精确行数断言（事务末尾 ROLLBACK 自动还原）
TRUNCATE TABLE
  public.journal_blocks,
  public.journal_locations,
  public.journals,
  public.trip_stops,
  public.locations,
  public.trips,
  public.media,
  private.admin_users
CASCADE;

-- ----------------------------------------------------------------------------
-- 0. 准备测试夹具（以 postgres 超级用户写入，测试结束自动 ROLLBACK）
-- ----------------------------------------------------------------------------
INSERT INTO auth.users (id, email)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'admin@example.com'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'viewer@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO private.admin_users (user_id, role)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'admin')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.media (id, storage_path, thumb_path, mime_type) VALUES
  ('10000000-0000-4000-8000-000000000001', 'media/cover.webp',     'thumbs/cover.webp',     'image/webp'),
  ('10000000-0000-4000-8000-000000000002', 'media/block.webp',     'thumbs/block.webp',     'image/webp'),
  ('10000000-0000-4000-8000-000000000003', 'media/flashback.webp', 'thumbs/flashback.webp', 'image/webp'),
  ('10000000-0000-4000-8000-000000000004', 'media/free.webp',      'thumbs/free.webp',      'image/webp');

INSERT INTO public.trips (id, title, slug, status) VALUES
  ('20000000-0000-4000-8000-000000000001', '已发布旅程', 'trip-pub',   'published'),
  ('20000000-0000-4000-8000-000000000002', '草稿旅程',   'trip-draft', 'draft');

INSERT INTO public.locations (id, name, slug, country, lng, lat) VALUES
  ('30000000-0000-4000-8000-000000000001', '京都',       'kyoto',      '日本', 135.75, 35.02),
  ('30000000-0000-4000-8000-000000000002', '奈良途经点', 'nara-stop',  '日本', 135.80, 34.68),
  ('30000000-0000-4000-8000-000000000003', '草稿途经点', 'draft-stop', '日本', 139.69, 35.68);

INSERT INTO public.trip_stops (id, trip_id, location_id, stop_order) VALUES
  ('60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 1),
  ('60000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 2),
  ('60000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', 1);

INSERT INTO public.journals (
  id, trip_id, title, slug, travel_date, node_type, status, cover_media_id,
  author_name, author_display_mode, permission_status, flashback_config
) VALUES
  (
    '40000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002', -- 关联草稿旅程的已发布手记
    '已发布手记', 'journal-pub', '2026-10-01', 'special', 'published',
    '10000000-0000-4000-8000-000000000001',
    '林一', 'name', 'self',
    '{"default_preset":"cinema","items":[{"media_id":"10000000-0000-4000-8000-000000000003","caption":"闪回"}]}'::jsonb
  ),
  (
    '40000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000001',
    '草稿手记', 'journal-draft', '2026-10-02', 'normal', 'draft', NULL,
    '林二', 'name', 'pending', '{}'::jsonb
  );

INSERT INTO public.journal_locations (journal_id, location_id, is_primary, sort_order) VALUES
  ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', true, 0);

INSERT INTO public.journal_blocks (id, journal_id, sort_order, block_type, payload) VALUES
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 1, 'image', '{"media_id":"10000000-0000-4000-8000-000000000002","caption":"街景"}'::jsonb),
  ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 2, 'text',  '{"content":"京都清晨的鸭川"}'::jsonb);

-- ----------------------------------------------------------------------------
-- 1. 匿名访客（anon）测试（9 项）
-- ----------------------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{}', true);

SELECT is((SELECT count(*)::int FROM public.public_journals), 1, 'anon 仅可见已发布手记');
SELECT is(
  (SELECT public_trip_id FROM public.public_journals WHERE id = '40000000-0000-4000-8000-000000000001'),
  NULL::uuid,
  'anon 读取关联草稿旅程的手记时 public_trip_id 为 NULL'
);
SELECT is((SELECT count(*)::int FROM public.location_map_cards), 1, 'anon 自动过滤 0 篇已发布手记的地点');
SELECT is(
  (SELECT count(*)::int FROM public.locations WHERE id = '30000000-0000-4000-8000-000000000002' AND lng IS NOT NULL AND lat IS NOT NULL),
  1,
  'anon 可读取已发布旅程中无已发布手记的站点地点及坐标'
);
SELECT is(
  (SELECT count(*)::int FROM public.location_map_cards WHERE id = '30000000-0000-4000-8000-000000000002'),
  0,
  '已发布旅程中的无手记站点不会因此出现在 location_map_cards'
);
SELECT is(
  (SELECT count(*)::int FROM public.locations WHERE id = '30000000-0000-4000-8000-000000000003'),
  0,
  '未发布旅程引用的无手记地点仍不对 anon 开放读取'
);
SELECT throws_ok($$SELECT * FROM private.admin_users$$, '42501', NULL, 'anon 无法查询 private.admin_users');
SELECT throws_ok(
  $$INSERT INTO public.locations (name, slug, country, lng, lat) VALUES ('x', 'x', 'JP', 0, 0)$$,
  '42501', NULL, 'anon 无法写入 public.locations'
);
SELECT throws_ok(
  $$SELECT public.is_current_user_admin()$$,
  '42501', NULL, 'anon 无法调用 public.is_current_user_admin()'
);

-- ----------------------------------------------------------------------------
-- 2. 普通登录用户（非管理员 authenticated）测试（7 项）
-- ----------------------------------------------------------------------------
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2","role":"authenticated"}', true);

SELECT is((SELECT count(*)::int FROM public.journals), 1, '普通 authenticated 仅可见已发布手记');
SELECT throws_ok($$SELECT * FROM private.admin_users$$, '42501', NULL, '普通 authenticated 无法查询 private.admin_users');
-- 注意：authenticated 拥有表级 UPDATE 权限，非管理员受 RLS 过滤时影响 0 行而非必然抛出 42501
-- （PostgreSQL 要求含数据修改的 CTE 位于顶层，故将 WITH updated AS 提到 SELECT is 外层）
WITH updated AS (
  UPDATE public.journals SET title = 'hacked' WHERE id = '40000000-0000-4000-8000-000000000001' RETURNING id
)
SELECT is(
  (SELECT count(*)::int FROM updated),
  0,
  '普通 authenticated 执行 UPDATE public.journals 被 RLS 过滤，影响 0 行'
);
SELECT is(
  (SELECT title FROM public.journals WHERE id = '40000000-0000-4000-8000-000000000001'),
  '已发布手记',
  '普通 authenticated 尝试 UPDATE 后，原手记标题未被修改'
);
SELECT is(public.is_current_user_admin(), false, '普通 authenticated 调用 public.is_current_user_admin() 返回 false');
SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000004')$$,
  '42501', NULL, '普通 authenticated 无法调用 admin_delete_media_checked'
);
SELECT throws_ok(
  $$SELECT public.admin_reorder_trip_stops(
    '20000000-0000-4000-8000-000000000001',
    ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  '42501', NULL, '普通 authenticated 无法调用 admin_reorder_trip_stops'
);

-- ----------------------------------------------------------------------------
-- 3. 管理员（admin authenticated）测试（28 项）
-- ----------------------------------------------------------------------------
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","role":"authenticated"}', true);

SELECT is(public.is_current_user_admin(), true, '管理员调用 public.is_current_user_admin() 返回 true');
SELECT is((SELECT count(*)::int FROM public.journals), 2, '管理员可直接读取草稿与已发布手记');

SELECT throws_ok(
  $$UPDATE public.journals SET status = 'published' WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23514', NULL, '同表 CHECK 拦截 permission_status = pending 的手记发布'
);

SELECT lives_ok(
  $$UPDATE public.journals SET permission_status = 'authorized', status = 'published' WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '管理员将 permission_status 置为 authorized 后可正常发布手记'
);

-- 禁止管理员直接 DELETE public.media
SELECT throws_ok(
  $$DELETE FROM public.media WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '42501', NULL, '管理员直接 DELETE public.media 被数据库权限拒绝'
);

-- 禁止管理员篡改已创建媒体的 storage_path / thumb_path（允许更新 alt_text）
SELECT throws_ok(
  $$UPDATE public.media SET storage_path = 'media/tampered.webp' WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '23514', NULL, '禁止修改 public.media.storage_path（23514）'
);
SELECT throws_ok(
  $$UPDATE public.media SET thumb_path = 'thumbs/tampered.webp' WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '23514', NULL, '禁止修改 public.media.thumb_path（23514）'
);
SELECT lives_ok(
  $$UPDATE public.media SET alt_text = '更新图片说明' WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '允许管理员更新 public.media.alt_text 等非路径字段'
);

-- 单事务安全重排 journal_blocks 与 trip_stops（DEFERRABLE 约束 + 父行锁，互换不触发 23505）
SELECT lives_ok(
  $$SELECT public.admin_reorder_journal_blocks(
    '40000000-0000-4000-8000-000000000001',
    ARRAY['50000000-0000-4000-8000-000000000002'::uuid, '50000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  'admin_reorder_journal_blocks 单事务互换排序不触发 23505'
);
SELECT lives_ok(
  $$SELECT public.admin_reorder_trip_stops(
    '20000000-0000-4000-8000-000000000001',
    ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  'admin_reorder_trip_stops 单事务互换排序不触发 23505'
);
SELECT is(
  (SELECT array_agg(id ORDER BY stop_order) FROM public.trip_stops WHERE trip_id = '20000000-0000-4000-8000-000000000001'),
  ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid],
  'admin_reorder_trip_stops 正确写入新站点顺序'
);
SELECT throws_ok(
  $$SELECT public.admin_reorder_trip_stops(
    '20000000-0000-4000-8000-000000000001',
    ARRAY['60000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  '23514', NULL, 'admin_reorder_trip_stops 传入不完整 ID 集合被拒绝（23514）'
);
SELECT is(
  (SELECT array_agg(id ORDER BY stop_order) FROM public.trip_stops WHERE trip_id = '20000000-0000-4000-8000-000000000001'),
  ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid],
  'admin_reorder_trip_stops 拒绝异常输入后原有站点顺序未被改变'
);

-- 受控 RPC 拒绝三类引用
SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000001')$$,
  '23503', NULL, '受控 RPC 拒绝删除仍被封面外键引用的媒体'
);

SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000002')$$,
  '23503', NULL, '受控 RPC 拒绝删除仍被 journal_blocks.payload 引用的媒体'
);

SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000003')$$,
  '23503', NULL, '受控 RPC 拒绝删除仍被 flashback_config 引用的媒体'
);

-- 写入不存在的 JSONB media_id 被触发器拒绝（23503）
SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 9, 'image', '{"media_id":"99999999-9999-4999-8999-999999999999"}'::jsonb)$$,
  '23503', NULL, 'journal_blocks.payload 写入不存在的 media_id 被触发器拒绝'
);

SELECT throws_ok(
  $$UPDATE public.journals
    SET flashback_config = '{"items":[{"media_id":"99999999-9999-4999-8999-999999999999"}]}'::jsonb
    WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23503', NULL, 'journals.flashback_config 写入不存在的 media_id 被触发器拒绝'
);

-- JSONB 缺失字段 / 错误类型 / NULL 安全约束（均须返回 23514，不得放行或抛 22023）
SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 3, 'heading', '{"level":2}'::jsonb)$$,
  '23514', NULL, 'heading 缺少 text 被 NULL 安全 CHECK 拒绝（23514）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 4, 'text', '{}'::jsonb)$$,
  '23514', NULL, 'text 缺少 content 被 NULL 安全 CHECK 拒绝（23514）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 5, 'dual_image', '{}'::jsonb)$$,
  '23514', NULL, 'dual_image 缺少 items 被安全拒绝（23514）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 6, 'dual_image', '{"items": null}'::jsonb)$$,
  '23514', NULL, 'dual_image.items 为 JSON null 被安全拒绝（23514，非 22023）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 7, 'dual_image', '{"items":[{"media_id":"10000000-0000-4000-8000-000000000004"}]}'::jsonb)$$,
  '23514', NULL, 'dual_image 少于 2 项被数据库约束拒绝（23514）'
);

SELECT throws_ok(
  $$UPDATE public.journals
    SET flashback_config = '{"items": null}'::jsonb
    WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23514', NULL, 'flashback_config.items 为 JSON null 被安全拒绝（23514，非 22023）'
);

SELECT throws_ok(
  $$UPDATE public.journals
    SET flashback_config = '{"items":[{"caption":"缺少 media_id"}]}'::jsonb
    WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23514', NULL, 'flashback_config.items 中对象缺少 media_id 被安全拒绝（23514）'
);

-- 删除无引用媒体返回实际路径、确认记录不存在、且删除后新增指向该 media_id 的 JSONB 引用被拒（23503）
SELECT is(
  (SELECT storage_path || '|' || thumb_path FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000004')),
  'media/free.webp|thumbs/free.webp',
  'admin_delete_media_checked 删除无引用媒体并返回实际 storage_path 与 thumb_path'
);

SELECT is(
  (SELECT count(*)::int FROM public.media WHERE id = '10000000-0000-4000-8000-000000000004'),
  0,
  '删除无引用媒体后，public.media 记录确实不存在'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 8, 'image', '{"media_id":"10000000-0000-4000-8000-000000000004"}'::jsonb)$$,
  '23503', NULL, '媒体记录删除后，再写入指向该 media_id 的 JSONB 引用被数据库拒绝（23503）'
);

SELECT * FROM finish();
ROLLBACK;
