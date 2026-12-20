import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from '../../features/admin/admin.module.css';
import { useMediaDelete } from '../../features/media/useMediaDelete';
import { useMediaUpload } from '../../features/media/useMediaUpload';
import type { MediaRow } from '../../lib/db/database.types';
import { resolveMediaUrl } from '../../lib/storage/mediaStorage';
import {
  fetchMediaReferenceSummary,
  listAdminMedia,
  updateMediaAltText,
  type MediaReferenceSummary,
} from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';

export function AdminMediaPage() {
  const [items, setItems] = useState<MediaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [altInput, setAltInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingDelete, setPendingDelete] = useState<MediaRow | null>(null);
  const [refSummary, setRefSummary] = useState<MediaReferenceSummary | null>(null);

  const loadMedia = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await listAdminMedia());
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(formatDbError(err, '读取媒体库失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMedia();
  }, [loadMedia]);

  const upload = useMediaUpload(() => {
    setAltInput('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    void loadMedia();
  });

  const del = useMediaDelete(() => {
    void loadMedia();
  });

  const openDeleteConfirm = async (media: MediaRow) => {
    setPendingDelete(media);
    setRefSummary(null);
    try {
      setRefSummary(await fetchMediaReferenceSummary(media.id));
    } catch {
      setRefSummary(null);
    }
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    await upload.uploadFile(file, altInput);
  };

  const handleUpdateAlt = async (media: MediaRow) => {
    const next = window.prompt('输入新的图片 alt 说明：', media.alt_text ?? '');
    if (next === null) return;
    try {
      await updateMediaAltText(media.id, next);
      await loadMedia();
    } catch (err) {
      setErrorMsg(formatDbError(err, '更新图片说明失败'));
    }
  };

  const deleteDescription = pendingDelete
    ? refSummary && refSummary.total > 0
      ? `检测到该图片当前存在 ${refSummary.total} 处引用（旅程封面 ${refSummary.tripCovers} / 地点封面 ${refSummary.locationCovers} / 手记封面 ${refSummary.journalCovers} / 正文块 ${refSummary.blockRefs} / 闪回 ${refSummary.flashbackRefs}）。\n\n继续执行时数据库 RPC 会以 23503 拒绝删除，原图将保持完好。`
      : `将先在浏览器 IndexedDB 记录 prepared 恢复任务，再调用数据库受控 RPC（admin_delete_media_checked）确认无引用并删除记录，最后清理 Storage 对象：${pendingDelete.storage_path}`
    : '';

  return (
    <div>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>媒体库</h1>
          <p className={styles.pageDesc}>
            浏览器端自动修正 EXIF 朝向、剥离 GPS/EXIF 隐私信息并生成双规格（展示图 ~1600px / 缩略图 ~400px）不可变路径上传。
          </p>
        </div>
      </div>

      {errorMsg ? <div className={styles.noticeError}>{errorMsg}</div> : null}
      {upload.error ? <div className={styles.noticeError}>{upload.error}</div> : null}
      {del.lastOutcome ? (
        <div
          className={
            del.lastOutcome.status === 'completed'
              ? styles.noticeOk
              : del.lastOutcome.status === 'refused_in_use'
                ? styles.noticeWarn
                : styles.noticeError
          }
          role="status"
        >
          {del.lastOutcome.message}
        </div>
      ) : null}

      {/* 上传面板 */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>上传新图片</h2>
        <div className={styles.formRow2} style={{ alignItems: 'end' }}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="media-alt-input">
              图片说明（alt，可选）
            </label>
            <input
              id="media-alt-input"
              className={styles.input}
              value={altInput}
              disabled={upload.uploading}
              onChange={(e) => setAltInput(e.target.value)}
              placeholder="例如：京都东山雨后石阶"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="media-file-input">
              选择 JPEG / PNG / WebP（≤ 20MB）
            </label>
            <input
              id="media-file-input"
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={upload.uploading}
              onChange={(e) => void handleFileChange(e.target.files?.[0])}
            />
          </div>
        </div>
        {upload.progressText ? (
          <div className={styles.itemMeta} style={{ marginTop: 10 }}>
            {upload.progressText}
          </div>
        ) : null}
      </section>

      {/* 前置 IndexedDB 三态待清理恢复队列 */}
      {del.pendingTasks.length > 0 ? (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>
            待恢复的媒体清理任务（IndexedDB · {del.pendingTasks.length}）
          </h2>
          <div className={styles.itemList}>
            {del.pendingTasks.map((task) => (
              <div key={task.mediaId} className={styles.itemCard}>
                <div className={styles.itemMain}>
                  <div className={styles.itemTitle} style={{ fontSize: 13 }}>
                    {task.mediaId}
                    <span className={`${styles.badge} ${styles.badgeWarn}`}>{task.status}</span>
                  </div>
                  <div className={styles.itemMeta}>
                    待清理路径：{task.remainingPaths.join(', ')}
                    {task.lastError ? ` · 上次错误：${task.lastError}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className={`${styles.btnPrimary} ${styles.btnSmall}`}
                  disabled={del.busyId === task.mediaId}
                  onClick={() => void del.recoverTask(task)}
                >
                  {task.status === 'db_deleted' ? '重试清理 Storage' : '恢复核查'}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 媒体网格 */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>已上传媒体（{items.length}）</h2>
        {loading ? (
          <div className={styles.emptyText}>正在加载媒体库…</div>
        ) : items.length === 0 ? (
          <div className={styles.emptyText}>暂无图片，请在上方上传。</div>
        ) : (
          <div className={styles.mediaGrid}>
            {items.map((media) => (
              <div key={media.id} className={styles.mediaCard}>
                <img
                  className={styles.mediaThumb}
                  src={resolveMediaUrl(media.thumb_path)}
                  alt={media.alt_text ?? media.storage_path}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.src.endsWith('/fallback-cover.svg')) {
                      img.src = '/fallback-cover.svg';
                    }
                  }}
                />
                <div className={styles.mediaBody}>
                  <div className={styles.itemTitle} style={{ fontSize: 13 }}>
                    {media.alt_text || '未命名图片'}
                  </div>
                  <div className={styles.mediaPath}>{media.storage_path}</div>
                  <div className={styles.mediaPath}>
                    {media.width ?? '?'}×{media.height ?? '?'} · {media.mime_type} ·{' '}
                    {media.exif_stripped ? '已剥离 EXIF' : '未处理'}
                  </div>
                  <div className={styles.btnRow} style={{ marginTop: 'auto', paddingTop: 4 }}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnSmall}`}
                      onClick={() => void handleUpdateAlt(media)}
                    >
                      改说明
                    </button>
                    <button
                      type="button"
                      className={`${styles.btnDanger} ${styles.btnSmall}`}
                      disabled={del.busyId === media.id}
                      onClick={() => void openDeleteConfirm(media)}
                    >
                      安全删除
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="安全删除媒体"
        description={deleteDescription}
        confirmLabel="执行安全删除"
        danger
        busy={Boolean(pendingDelete && del.busyId === pendingDelete.id)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          void del.deleteMedia(target);
        }}
      />
    </div>
  );
}
