import { getSupabaseClient } from './client';
import { formatDbError } from '../../utils/errorFormat';
import { isValidUuid } from '../../utils/uuid';

export interface JournalComment {
  id: string;
  journalId: string;
  userId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface MediaLikeState {
  count: number;
  likedByMe: boolean;
}

interface EngagementErrorLike {
  code?: string;
  message?: string;
}

function isMissingEngagementSchema(error: unknown): boolean {
  const info = (typeof error === 'object' && error !== null
    ? error
    : {}) as EngagementErrorLike;
  const message = info.message ?? '';
  return (
    info.code === '42P01' ||
    info.code === 'PGRST205' ||
    /journal_comments|media_likes/i.test(message) &&
      /does not exist|schema cache|not find/i.test(message)
  );
}

function toEngagementError(error: unknown, fallback: string): Error {
  if (isMissingEngagementSchema(error)) {
    return new Error(
      '评论与点赞服务尚未启用，请先在 Supabase 应用迁移文件 20260101001000_public_engagement.sql。'
    );
  }
  const info = (typeof error === 'object' && error !== null
    ? error
    : {}) as EngagementErrorLike;
  if (info.code === '42501') {
    return new Error('当前账号没有执行此互动操作的权限。');
  }
  return new Error(formatDbError(error, fallback));
}

const COMMENT_COLUMNS = 'id,journal_id,user_id,author_name,content,created_at';

export async function listJournalComments(
  journalId: string
): Promise<JournalComment[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('journal_comments')
    .select(COMMENT_COLUMNS)
    .eq('journal_id', journalId)
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) throw toEngagementError(error, '读取评论失败');
  return (data ?? []).map((row) => ({
    id: row.id,
    journalId: row.journal_id,
    userId: row.user_id,
    authorName: row.author_name,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export async function createJournalComment(input: {
  journalId: string;
  userId: string;
  authorName: string;
  content: string;
}): Promise<JournalComment> {
  const content = input.content.trim();
  const authorName = input.authorName.trim();
  if (!content) throw new Error('请输入评论内容。');
  if (content.length > 1000) throw new Error('评论内容不能超过 1000 字。');
  if (!authorName) throw new Error('请先设置显示名称后再评论。');
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('journal_comments')
    .insert({
      journal_id: input.journalId,
      user_id: input.userId,
      author_name: authorName.slice(0, 40),
      content,
    })
    .select(COMMENT_COLUMNS)
    .single();
  if (error) throw toEngagementError(error, '发表评论失败');
  return {
    id: data.id,
    journalId: data.journal_id,
    userId: data.user_id,
    authorName: data.author_name,
    content: data.content,
    createdAt: data.created_at,
  };
}

export async function deleteJournalComment(
  commentId: string,
  userId: string
): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client
    .from('journal_comments')
    .delete()
    .eq('id', commentId)
    .eq('user_id', userId);
  if (error) throw toEngagementError(error, '删除评论失败');
}

/** 一次读取所需媒体的全部点赞行，在客户端聚合总数并标记当前用户是否已赞。 */
export async function listMediaLikeStates(
  mediaIds: readonly string[],
  userId: string | null
): Promise<Record<string, MediaLikeState>> {
  const uniqueIds = Array.from(new Set(mediaIds.filter(isValidUuid)));
  const result: Record<string, MediaLikeState> = {};
  for (const id of uniqueIds) {
    result[id] = { count: 0, likedByMe: false };
  }
  if (uniqueIds.length === 0) return result;

  const client = getSupabaseClient();
  const { data, error } = await client
    .from('media_likes')
    .select('media_id,user_id')
    .in('media_id', uniqueIds);
  if (error) throw toEngagementError(error, '读取图片点赞失败');
  for (const row of data ?? []) {
    const current = result[row.media_id] ?? { count: 0, likedByMe: false };
    current.count += 1;
    if (userId && row.user_id === userId) current.likedByMe = true;
    result[row.media_id] = current;
  }
  return result;
}

export async function likeMedia(mediaId: string, userId: string): Promise<void> {
  if (!isValidUuid(mediaId)) throw new Error('无法点赞，照片缺少有效的媒体标识。');
  const client = getSupabaseClient();
  const { error } = await client
    .from('media_likes')
    .insert({ media_id: mediaId, user_id: userId });
  if (error) {
    if (error.code === '23505') return;
    throw toEngagementError(error, '点赞失败');
  }
}

export async function unlikeMedia(mediaId: string, userId: string): Promise<void> {
  if (!isValidUuid(mediaId)) throw new Error('无法取消点赞，照片缺少有效的媒体标识。');
  const client = getSupabaseClient();
  const { error } = await client
    .from('media_likes')
    .delete()
    .eq('media_id', mediaId)
    .eq('user_id', userId);
  if (error) throw toEngagementError(error, '取消点赞失败');
}
