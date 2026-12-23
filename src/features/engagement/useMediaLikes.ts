import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  likeMedia,
  listMediaLikeStates,
  unlikeMedia,
  type MediaLikeState,
} from '../../lib/supabase/engagementApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { requestPublicAuth } from '../account/accountEvents';

export interface UseMediaLikesResult {
  states: Record<string, MediaLikeState>;
  pendingIds: ReadonlySet<string>;
  error: string | null;
  toggleLike: (mediaId: string) => Promise<boolean>;
  clearError: () => void;
}

/** 共享的图片点赞状态：读取真实计数、按当前登录用户标记已赞，并做乐观更新。 */
export function useMediaLikes(
  mediaIds: readonly string[]
): UseMediaLikesResult {
  const userId = useAuthStore((state) => state.userId);
  const idsKey = useMemo(
    () => Array.from(new Set(mediaIds.filter(Boolean))).sort().join('|'),
    [mediaIds]
  );
  const ids = useMemo(() => (idsKey ? idsKey.split('|') : []), [idsKey]);
  const [states, setStates] = useState<Record<string, MediaLikeState>>({});
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const statesRef = useRef(states);
  statesRef.current = states;
  const pendingRef = useRef(pendingIds);
  pendingRef.current = pendingIds;

  useEffect(() => {
    let cancelled = false;
    if (ids.length === 0) {
      setStates({});
      return;
    }
    listMediaLikeStates(ids, userId)
      .then((next) => {
        if (!cancelled) {
          statesRef.current = next;
          setStates(next);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setStates({});
          setError(
            cause instanceof Error ? cause.message : '读取图片点赞失败'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ids, userId]);

  const toggleLike = useCallback(
    async (mediaId: string): Promise<boolean> => {
      if (!userId) {
        requestPublicAuth({
          mode: 'login',
          message: '登录后即可为旅行照片点亮爱心。',
        });
        return false;
      }
      if (!mediaId || pendingRef.current.has(mediaId)) return false;

      const before = statesRef.current[mediaId] ?? {
        count: 0,
        likedByMe: false,
      };
      const next: MediaLikeState = {
        count: Math.max(0, before.count + (before.likedByMe ? -1 : 1)),
        likedByMe: !before.likedByMe,
      };
      const applyState = (value: MediaLikeState) => {
        statesRef.current = { ...statesRef.current, [mediaId]: value };
        setStates((prev) => ({ ...prev, [mediaId]: value }));
      };
      const markPending = (pending: boolean) => {
        const updated = new Set(pendingRef.current);
        if (pending) updated.add(mediaId);
        else updated.delete(mediaId);
        pendingRef.current = updated;
        setPendingIds(updated);
      };

      applyState(next);
      markPending(true);
      try {
        if (before.likedByMe) {
          await unlikeMedia(mediaId, userId);
        } else {
          await likeMedia(mediaId, userId);
        }
        setError(null);
        return true;
      } catch (cause: unknown) {
        if (statesRef.current[mediaId]?.likedByMe === next.likedByMe) {
          applyState(before);
        }
        setError(cause instanceof Error ? cause.message : '操作点赞失败');
        return false;
      } finally {
        markPending(false);
      }
    },
    [userId]
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    states,
    pendingIds,
    error,
    toggleLike,
    clearError,
  };
}
