-- ============================================================================
-- Migration 0008: 媒体库文件夹分组（方案 B：独立 media_folders 表 + media.folder_id）
-- 授权依据：《旅行手账档案馆：整体产品体验升级与工程实施正式启动指令》第九章
-- 设计要点：
--   1. 新增 public.media_folders（非嵌套单层分组，支持排序）
--   2. 为 public.media 增加可空外键 folder_id REFERENCES public.media_folders(id) ON DELETE SET NULL
--   3. 删除文件夹仅将关联照片的 folder_id 置为 NULL（移回未分组），绝不删除照片或 Storage 对象
--   4. 严格遵循最小权限与 private.is_admin() 白名单 RLS，匿名与普通登录用户均无读写权限
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.media_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) > 0 AND char_length(name) <= 80),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_media_folders_sort_order
  ON public.media_folders (sort_order ASC, created_at ASC);

ALTER TABLE public.media
  ADD COLUMN IF NOT EXISTS folder_id uuid REFERENCES public.media_folders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_media_folder_id
  ON public.media (folder_id);

-- 严格最小权限：仅授予 authenticated 表级权限，由 RLS 进一步强制校验 private.is_admin()
REVOKE ALL ON TABLE public.media_folders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.media_folders TO authenticated;

ALTER TABLE public.media_folders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS media_folders_admin_all ON public.media_folders;
CREATE POLICY media_folders_admin_all
  ON public.media_folders
  FOR ALL
  TO authenticated
  USING (private.is_admin())
  WITH CHECK (private.is_admin());
