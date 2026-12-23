-- ============================================================================
-- Migration 0010: 公开访客互动（手记评论 / 图片点赞）
-- 设计边界：
--   1. 仅新增两张参与表，不改动既有手记、媒体、Storage 与管理员字段。
--   2. 评论仅存在于已发布手记；写入者必须为本人（auth.uid()）；可删除自己的评论，管理员可协助删除。
--   3. 点赞以 (media_id, user_id) 为主键，天然幂等；仅本人可写入 / 取消，读取用于公开点赞统计。
--   4. 全部业务数据仍由 RLS 强制执行，前端仅使用 anon/publishable 客户端。
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.journal_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id uuid NOT NULL REFERENCES public.journals(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  author_name text NOT NULL,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT journal_comments_author_name_length
    CHECK (char_length(btrim(author_name)) BETWEEN 1 AND 40),
  CONSTRAINT journal_comments_content_length
    CHECK (char_length(btrim(content)) BETWEEN 1 AND 1000)
);

CREATE INDEX IF NOT EXISTS idx_journal_comments_journal_created
  ON public.journal_comments (journal_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.media_likes (
  media_id uuid NOT NULL REFERENCES public.media(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (media_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_media_likes_user_media
  ON public.media_likes (user_id, media_id);

ALTER TABLE public.journal_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_likes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.journal_comments, public.media_likes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.journal_comments, public.media_likes TO anon, authenticated;
GRANT INSERT, DELETE ON public.journal_comments, public.media_likes TO authenticated;

-- --- 手记评论策略 ---
DROP POLICY IF EXISTS journal_comments_select_published ON public.journal_comments;
CREATE POLICY journal_comments_select_published
  ON public.journal_comments FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.public_journals pj WHERE pj.id = journal_id
    )
  );

DROP POLICY IF EXISTS journal_comments_insert_own ON public.journal_comments;
CREATE POLICY journal_comments_insert_own
  ON public.journal_comments FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.public_journals pj WHERE pj.id = journal_id
    )
  );

DROP POLICY IF EXISTS journal_comments_delete_own_or_admin ON public.journal_comments;
CREATE POLICY journal_comments_delete_own_or_admin
  ON public.journal_comments FOR DELETE TO authenticated
  USING (user_id = auth.uid() OR private.is_admin());

-- --- 图片点赞策略 ---
DROP POLICY IF EXISTS media_likes_select_public ON public.media_likes;
CREATE POLICY media_likes_select_public
  ON public.media_likes FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS media_likes_insert_own ON public.media_likes;
CREATE POLICY media_likes_insert_own
  ON public.media_likes FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS media_likes_delete_own_or_admin ON public.media_likes;
CREATE POLICY media_likes_delete_own_or_admin
  ON public.media_likes FOR DELETE TO authenticated
  USING (user_id = auth.uid() OR private.is_admin());
