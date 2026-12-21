-- ============================================================================
-- Migration 0009: 媒体库文件夹支持多级嵌套（向后兼容扩展）
-- 设计要点：
--   1. 为 public.media_folders 增加可空自引用外键 parent_id（NULL 表示顶层根目录）
--   2. ON DELETE SET NULL：删除父文件夹时，其子文件夹安全提升至根目录，绝不丢失子目录与照片
--   3. CHECK (parent_id IS NULL OR parent_id <> id)：数据库层兜底禁止自循环
--   4. 保留既有 RLS 与最小权限策略不变（private.is_admin()）
-- ============================================================================

ALTER TABLE public.media_folders
  ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES public.media_folders(id) ON DELETE SET NULL;

DO $$
BEGIN
  ALTER TABLE public.media_folders
    ADD CONSTRAINT media_folders_no_self_parent
    CHECK (parent_id IS NULL OR parent_id <> id);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_media_folders_parent_sort
  ON public.media_folders (parent_id, sort_order ASC, created_at ASC);
