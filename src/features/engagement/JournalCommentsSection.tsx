import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { createJournalComment, deleteJournalComment, listJournalComments, type JournalComment } from '../../lib/supabase/engagementApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { requestPublicAuth } from '../account/accountEvents';
import { UserAvatar } from '../account/UserAvatar';
import styles from './JournalCommentsSection.module.css';

export interface JournalCommentsSectionProps {
  journalId: string;
}

function formatCommentTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** 正式阅读页底部的手记评论区；真实读写由 Supabase RLS 约束。 */
export function JournalCommentsSection({ journalId }: JournalCommentsSectionProps) {
  // 地点档案会同时渲染多篇全文手记，每篇评论区必须有独立的标题 id。
  const headingId = `journal-comments-title-${useId().replace(/:/g, '')}`;
  const userId = useAuthStore((state) => state.userId);
  const displayName = useAuthStore((state) => state.displayName);
  const email = useAuthStore((state) => state.email);
  const isAdmin = useAuthStore((state) => state.isAdmin);
  const [comments, setComments] = useState<JournalComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const authorName = displayName?.trim() || email?.split('@')[0] || '旅行者';

  const loadComments = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listJournalComments(journalId);
      setComments(rows);
      setLoadError(null);
    } catch (cause: unknown) {
      setLoadError(cause instanceof Error ? cause.message : '读取评论失败');
    } finally {
      setLoading(false);
    }
  }, [journalId]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!userId) {
      requestPublicAuth({ mode: 'login', message: '登录后即可发表评论。' });
      return;
    }
    const clean = content.trim();
    if (!clean) {
      setSubmitError('写下点什么再发表吧。');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createJournalComment({
        journalId,
        userId,
        authorName,
        content: clean,
      });
      setComments((prev) => [...prev, created]);
      setContent('');
    } catch (cause: unknown) {
      setSubmitError(cause instanceof Error ? cause.message : '发表评论失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (comment: JournalComment) => {
    if (!userId) return;
    setDeletingId(comment.id);
    setSubmitError(null);
    try {
      await deleteJournalComment(comment.id, userId);
      setComments((prev) => prev.filter((item) => item.id !== comment.id));
    } catch (cause: unknown) {
      setSubmitError(cause instanceof Error ? cause.message : '删除评论失败');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className={styles.section} aria-labelledby={headingId} data-testid="journal-comments-section">
      <div className={styles.headingRow}>
        <div>
          <span className={styles.eyebrow}>TRAVEL NOTES</span>
          <h2 id={headingId} className={styles.title}>
            旅人手记评论 <span className={styles.count}>{comments.length}</span>
          </h2>
        </div>
        <span className={styles.headingLine} aria-hidden="true" />
      </div>

      {userId ? (
        <form className={styles.composer} onSubmit={(event) => void handleSubmit(event)}>
          <UserAvatar name={authorName} size={34} />
          <div className={styles.composerBody}>
            <textarea
              className={styles.textarea}
              value={content}
              maxLength={1000}
              rows={3}
              disabled={submitting}
              placeholder={`以「${authorName}」的身份写下你的评论…`}
              onChange={(event) => setContent(event.target.value)}
              data-testid="journal-comment-input"
            />
            <div className={styles.composerFooter}>
              <span className={styles.charCount}>{content.length} / 1000</span>
              <button type="submit" className={styles.submitBtn} disabled={submitting || !content.trim()} data-testid="journal-comment-submit">
                {submitting ? '发表中…' : '发表评论'}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className={styles.loginPrompt}>
          <span>登录后，可以为这篇手记留下你的旅途回响。</span>
          <button
            type="button"
            className={styles.loginBtn}
            onClick={() => requestPublicAuth({ mode: 'login', message: '登录后即可发表评论。' })}
            data-testid="journal-comment-login"
          >
            登录 / 注册
          </button>
        </div>
      )}

      {submitError ? <div className={styles.error} role="alert">{submitError}</div> : null}
      {loadError ? (
        <div className={styles.error} role="alert">
          {loadError}
          <button type="button" className={styles.retryBtn} onClick={() => void loadComments()}>重试</button>
        </div>
      ) : null}

      {loading ? (
        <div className={styles.empty}>正在读取旅人评论…</div>
      ) : comments.length === 0 && !loadError ? (
        <div className={styles.empty}>还没有评论，来做第一个留下足迹的人吧。</div>
      ) : (
        <ol className={styles.list}>
          {comments.map((comment) => (
            <li key={comment.id} className={styles.item} data-testid="journal-comment-item">
              <UserAvatar name={comment.authorName} size={32} />
              <div className={styles.itemBody}>
                <div className={styles.itemMeta}>
                  <strong>{comment.authorName}</strong>
                  {comment.userId === userId ? <span className={styles.mine}>我</span> : null}
                  <time dateTime={comment.createdAt}>{formatCommentTime(comment.createdAt)}</time>
                  {comment.userId === userId || isAdmin ? (
                    <button
                      type="button"
                      className={styles.deleteBtn}
                      disabled={deletingId === comment.id}
                      onClick={() => void handleDelete(comment)}
                    >
                      {deletingId === comment.id ? '删除中…' : '删除'}
                    </button>
                  ) : null}
                </div>
                <p className={styles.itemText}>{comment.content}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
