-- ============================================================================
-- Migration 0007: Supabase Storage Bucket 与管理员写策略
-- 依据：docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 4.6 节
-- 说明：
--   - journal-media 设为 Public Bucket：访客凭公开 URL 读取图片
--   - 上传、列举、修改与删除仅限管理员（private.is_admin()）
-- ============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('journal-media', 'journal-media', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS storage_admin_select ON storage.objects;
CREATE POLICY storage_admin_select ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'journal-media' AND private.is_admin());

DROP POLICY IF EXISTS storage_admin_insert ON storage.objects;
CREATE POLICY storage_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'journal-media' AND private.is_admin());

DROP POLICY IF EXISTS storage_admin_update ON storage.objects;
CREATE POLICY storage_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'journal-media' AND private.is_admin())
  WITH CHECK (bucket_id = 'journal-media' AND private.is_admin());

DROP POLICY IF EXISTS storage_admin_delete ON storage.objects;
CREATE POLICY storage_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'journal-media' AND private.is_admin());
