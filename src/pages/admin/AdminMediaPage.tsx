import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from '../../features/admin/admin.module.css';
import { useBatchMediaUpload } from '../../features/media/useBatchMediaUpload';
import { useMediaDelete } from '../../features/media/useMediaDelete';
import type { MediaFolderRow, MediaRow } from '../../lib/db/database.types';
import { resolveMediaUrl } from '../../lib/storage/mediaStorage';
import {
  createMediaFolder,
  deleteMediaFolder,
  fetchMediaReferenceSummary,
  listAdminMedia,
  listMediaFolders,
  moveMediaToFolder,
  renameMediaFolder,
  reorderMediaFolders,
  updateMediaAltText,
  type MediaReferenceSummary,
} from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';

type FolderFilter = 'all' | 'ungrouped' | string;

const STATUS_LABELS = {
  queued: '排队中',
  processing: '去 EXIF / 压缩中',
  uploading: '上传中',
  done: '已完成',
  error: '失败',
} as const;

export function AdminMediaPage() {
  const [items, setItems] = useState<MediaRow[]>([]);
  const [folders, setFolders] = useState<MediaFolderRow[]>([]);
  const [activeFolder, setActiveFolder] = useState<FolderFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [newFolderName, setNewFolderName] = useState('');
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>('');
  const [dragOver, setDragOver] = useState(false);

  const [loading, setLoading] = useState(true);
  const [folderBusy, setFolderBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingDelete, setPendingDelete] = useState<MediaRow | null>(null);
  const [pendingDeleteFolder, setPendingDeleteFolder] =
    useState<MediaFolderRow | null>(null);
  const [refSummary, setRefSummary] = useState<MediaReferenceSummary | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mediaRows, folderRows] = await Promise.all([
        listAdminMedia(),
        listMediaFolders().catch(() => [] as MediaFolderRow[]),
      ]);
      setItems(mediaRows);
      setFolders(folderRows);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(formatDbError(err, '读取媒体库失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const batchUpload = useBatchMediaUpload((inserted) => {
    setItems((prev) => [inserted, ...prev.filter((m) => m.id !== inserted.id)]);
  });

  const del = useMediaDelete(() => {
    void loadAll();
  });

  const uploadTargetFolderId =
    activeFolder === 'all' || activeFolder === 'ungrouped' ? null : activeFolder;

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    let ungrouped = 0;
    for (const item of items) {
      if (item.folder_id) {
        map.set(item.folder_id, (map.get(item.folder_id) ?? 0) + 1);
      } else {
        ungrouped += 1;
      }
    }
    return { map, ungrouped };
  }, [items]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) {
      map.set(f.id, f.name);
    }
    return map;
  }, [folders]);

  const visibleItems = useMemo(() => {
    if (activeFolder === 'all') {
      return items;
    }
    if (activeFolder === 'ungrouped') {
      return items.filter((m) => !m.folder_id);
    }
    return items.filter((m) => m.folder_id === activeFolder);
  }, [items, activeFolder]);

  const handleEnqueueFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    batchUpload.enqueueFiles(files, uploadTargetFolderId);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const created = await createMediaFolder(clean, folders.length);
      setNewFolderName('');
      setFolders((prev) => [...prev, created]);
      setActiveFolder(created.id);
      setOkMsg(`已新建文件夹「${created.name}」。`);
    } catch (err) {
      setErrorMsg(formatDbError(err, '创建文件夹失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleRenameFolder = async (folder: MediaFolderRow) => {
    const next = window.prompt('输入新的文件夹名称：', folder.name);
    if (next === null || !next.trim() || next.trim() === folder.name) return;
    setFolderBusy(true);
    setErrorMsg(null);
    try {
      const updated = await renameMediaFolder(folder.id, next);
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)));
      setOkMsg(`已重命名文件夹为「${updated.name}」。`);
    } catch (err) {
      setErrorMsg(formatDbError(err, '重命名文件夹失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleMoveFolderOrder = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= folders.length) return;
    const reordered = folders.slice();
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setFolders(reordered);
    try {
      await reorderMediaFolders(reordered.map((f) => f.id));
    } catch (err) {
      setErrorMsg(formatDbError(err, '更新文件夹顺序失败'));
      void loadAll();
    }
  };

  const handleConfirmDeleteFolder = async () => {
    if (!pendingDeleteFolder) return;
    const target = pendingDeleteFolder;
    setPendingDeleteFolder(null);
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await deleteMediaFolder(target.id);
      if (activeFolder === target.id) {
        setActiveFolder('all');
      }
      await loadAll();
      setOkMsg(`已删除文件夹「${target.name}」，原有照片已安全保留并移回「未分组」。`);
    } catch (err) {
      setErrorMsg(formatDbError(err, '删除文件夹失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const toggleSelect = (mediaId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(mediaId)) next.delete(mediaId);
      else next.add(mediaId);
      return next;
    });
  };

  const handleBatchMove = async () => {
    if (selectedIds.size === 0) return;
    const targetId = moveTargetFolderId === '' ? null : moveTargetFolderId;
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await moveMediaToFolder(Array.from(selectedIds), targetId);
      const count = selectedIds.size;
      setSelectedIds(new Set());
      await loadAll();
      const targetName = targetId
        ? folderNameById.get(targetId) ?? '目标文件夹'
        : '未分组';
      setOkMsg(`已将 ${count} 张照片移至「${targetName}」。`);
    } catch (err) {
      setErrorMsg(formatDbError(err, '移动照片失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const openDeleteConfirm = async (media: MediaRow) => {
    setPendingDelete(media);
    setRefSummary(null);
    try {
      setRefSummary(await fetchMediaReferenceSummary(media.id));
    } catch {
      setRefSummary(null);
    }
  };

  const handleUpdateAlt = async (media: MediaRow) => {
    const next = window.prompt('输入新的图片 alt 说明：', media.alt_text ?? '');
    if (next === null) return;
    try {
      await updateMediaAltText(media.id, next);
      await loadAll();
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
          <h1 className={styles.pageTitle}>媒体库与文件夹管理</h1>
          <p className={styles.pageDesc}>
            支持批量拖拽并发上传（自动去 EXIF 朝向修正与双规格 WebP）、单层文件夹分类整理与引用保护安全删图。
          </p>
        </div>
      </div>

      {errorMsg ? <div className={styles.noticeError}>{errorMsg}</div> : null}
      {okMsg ? <div className={styles.noticeOk}>{okMsg}</div> : null}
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

      {/* 1. 批量上传面板（支持多选与拖放，2 并发） */}
      <section className={styles.panel} data-tour="media-batch-upload">
        <div className={styles.pageHeader} style={{ marginBottom: 10 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            批量上传图片
            {uploadTargetFolderId ? (
              <span className={`${styles.badge} ${styles.badgePub}`} style={{ marginLeft: 8 }}>
                目标文件夹：{folderNameById.get(uploadTargetFolderId)}
              </span>
            ) : (
              <span className={`${styles.badge} ${styles.badgeDraft}`} style={{ marginLeft: 8 }}>
                默认放入未分组
              </span>
            )}
          </h2>
          {batchUpload.doneCount > 0 ? (
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.btnSmall}`}
              onClick={batchUpload.clearCompleted}
            >
              清空已完成记录
            </button>
          ) : null}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            handleEnqueueFiles(e.dataTransfer.files);
          }}
          style={{
            padding: '20px 16px',
            border: `2px dashed ${dragOver ? 'var(--rust)' : '#d2c5b0'}`,
            borderRadius: 12,
            background: dragOver ? '#fff6f2' : '#faf6ee',
            textAlign: 'center',
            transition: 'border-color 0.16s ease, background-color 0.16s ease',
          }}
        >
          <p style={{ margin: '0 0 10px', fontSize: 13.5, color: '#473e34' }}>
            将多张 JPEG / PNG / WebP 照片拖放到此处，或点击下方按钮一次选择多张（2 并发队列）
          </p>
          <input
            ref={fileInputRef}
            id="media-batch-file-input"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handleEnqueueFiles(e.target.files)}
            data-testid="media-batch-input"
          />
        </div>

        {batchUpload.totalCount > 0 ? (
          <div style={{ marginTop: 12 }} data-testid="batch-upload-queue">
            <div className={styles.itemMeta} style={{ marginBottom: 8 }}>
              总进度：已完成 {batchUpload.doneCount} / {batchUpload.totalCount}
              {batchUpload.activeCount > 0 ? ` · 进行中 ${batchUpload.activeCount}` : ''}
              {batchUpload.errorCount > 0 ? ` · 失败 ${batchUpload.errorCount}` : ''}
            </div>
            <div className={styles.itemList}>
              {batchUpload.items.map((task) => (
                <div key={task.localId} className={styles.itemCard}>
                  <div className={styles.itemMain}>
                    <div className={styles.itemTitle} style={{ fontSize: 13 }}>
                      <span>{task.fileName}</span>
                      <span
                        className={`${styles.badge} ${
                          task.status === 'done'
                            ? styles.badgePub
                            : task.status === 'error'
                              ? styles.badgeWarn
                              : styles.badgeDraft
                        }`}
                      >
                        {STATUS_LABELS[task.status]}
                      </span>
                    </div>
                    {task.error ? (
                      <div className={styles.itemMeta} style={{ color: '#9c2f1b' }}>
                        {task.error}
                      </div>
                    ) : null}
                  </div>
                  {task.status === 'error' ? (
                    <button
                      type="button"
                      className={`${styles.btnPrimary} ${styles.btnSmall}`}
                      onClick={() => batchUpload.retryItem(task.localId)}
                    >
                      单独重试
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* 2. 文件夹管理与筛选栏 */}
      <section className={styles.panel} data-tour="media-folders">
        <div className={styles.pageHeader} style={{ marginBottom: 10 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            照片文件夹（{folders.length}）
          </h2>
          <div className={styles.btnRow}>
            <input
              type="text"
              className={styles.input}
              style={{ width: 200 }}
              value={newFolderName}
              disabled={folderBusy}
              placeholder="输入新文件夹名称…"
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateFolder();
                }
              }}
              data-testid="new-folder-input"
            />
            <button
              type="button"
              className={`${styles.btnPrimary} ${styles.btnSmall}`}
              disabled={folderBusy || !newFolderName.trim()}
              onClick={() => void handleCreateFolder()}
              data-testid="create-folder-btn"
            >
              + 新建文件夹
            </button>
          </div>
        </div>

        <div className={styles.btnRow} style={{ flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className={`${
              activeFolder === 'all' ? styles.btnPrimary : styles.btn
            } ${styles.btnSmall}`}
            onClick={() => setActiveFolder('all')}
          >
            全部照片 ({items.length})
          </button>
          <button
            type="button"
            className={`${
              activeFolder === 'ungrouped' ? styles.btnPrimary : styles.btn
            } ${styles.btnSmall}`}
            onClick={() => setActiveFolder('ungrouped')}
          >
            未分组 ({folderCounts.ungrouped})
          </button>
          {folders.map((folder, index) => {
            const count = folderCounts.map.get(folder.id) ?? 0;
            const active = activeFolder === folder.id;
            return (
              <div
                key={folder.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 4px',
                  borderRadius: 10,
                  border: `1px solid ${active ? 'var(--rust)' : '#ded4c2'}`,
                  background: active ? '#fff4ef' : '#faf6ee',
                }}
              >
                <button
                  type="button"
                  className={`${active ? styles.btnPrimary : styles.btnGhost} ${styles.btnSmall}`}
                  onClick={() => setActiveFolder(folder.id)}
                >
                  {folder.name} ({count})
                </button>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSmall}`}
                  title="前移"
                  disabled={index === 0 || folderBusy}
                  onClick={() => void handleMoveFolderOrder(index, -1)}
                >
                  ←
                </button>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSmall}`}
                  title="后移"
                  disabled={index === folders.length - 1 || folderBusy}
                  onClick={() => void handleMoveFolderOrder(index, 1)}
                >
                  →
                </button>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSmall}`}
                  title="重命名文件夹"
                  disabled={folderBusy}
                  onClick={() => void handleRenameFolder(folder)}
                >
                  改名
                </button>
                <button
                  type="button"
                  className={`${styles.btnDanger} ${styles.btnSmall}`}
                  title="删除文件夹（保留照片）"
                  disabled={folderBusy}
                  onClick={() => setPendingDeleteFolder(folder)}
                >
                  删
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. 前置 IndexedDB 三态待清理恢复队列 */}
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

      {/* 4. 媒体网格 + 批量移动工具条 */}
      <section className={styles.panel} data-tour="media-grid">
        <div className={styles.pageHeader} style={{ marginBottom: 12 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            当前视图照片（{visibleItems.length}）
          </h2>
          <div className={styles.btnRow}>
            {visibleItems.length > 0 ? (
              <button
                type="button"
                className={`${styles.btnGhost} ${styles.btnSmall}`}
                onClick={() => {
                  if (selectedIds.size === visibleItems.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(visibleItems.map((m) => m.id)));
                  }
                }}
              >
                {selectedIds.size === visibleItems.length && visibleItems.length > 0
                  ? '取消全选'
                  : '全选当前'}
              </button>
            ) : null}
            {selectedIds.size > 0 ? (
              <>
                <select
                  className={styles.select}
                  style={{ width: 160 }}
                  aria-label="选择目标文件夹"
                  value={moveTargetFolderId}
                  onChange={(e) => setMoveTargetFolderId(e.target.value)}
                >
                  <option value="">移回未分组</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      移至：{f.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`${styles.btnPrimary} ${styles.btnSmall}`}
                  disabled={folderBusy}
                  onClick={() => void handleBatchMove()}
                >
                  移动已选 ({selectedIds.size})
                </button>
              </>
            ) : null}
          </div>
        </div>

        {loading ? (
          <div className={styles.emptyText}>正在加载媒体库…</div>
        ) : visibleItems.length === 0 ? (
          <div className={styles.emptyText}>该视图下暂无照片，可在上方拖放上传或移动照片至此。</div>
        ) : (
          <div className={styles.mediaGrid}>
            {visibleItems.map((media) => {
              const checked = selectedIds.has(media.id);
              const folderLabel = media.folder_id
                ? folderNameById.get(media.folder_id) ?? '已分组'
                : '未分组';
              return (
                <div
                  key={media.id}
                  className={styles.mediaCard}
                  style={{
                    borderColor: checked ? 'var(--rust)' : undefined,
                    boxShadow: checked ? '0 0 0 2px rgba(169, 82, 59, 0.2)' : undefined,
                  }}
                >
                  <div style={{ position: 'relative' }}>
                    <img
                      className={styles.mediaThumb}
                      src={resolveMediaUrl(media.thumb_path)}
                      alt={media.alt_text ?? media.storage_path}
                      onClick={() => toggleSelect(media.id)}
                      style={{ cursor: 'pointer' }}
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.src.endsWith('/fallback-cover.svg')) {
                          img.src = '/fallback-cover.svg';
                        }
                      }}
                    />
                    <label
                      style={{
                        position: 'absolute',
                        top: 8,
                        left: 8,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: checked
                          ? 'var(--rust)'
                          : 'rgba(18, 22, 30, 0.72)',
                        color: '#ffffff',
                        fontSize: 10.5,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(media.id)}
                        style={{ margin: 0 }}
                      />
                      <span>{folderLabel}</span>
                    </label>
                  </div>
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
              );
            })}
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

      <ConfirmDialog
        open={Boolean(pendingDeleteFolder)}
        title="删除文件夹"
        description={`确认删除文件夹「${pendingDeleteFolder?.name ?? ''}」吗？\n\n注意：仅删除该分组文件夹，原文件夹内的所有照片记录、Storage 文件及手记引用均完好保留，自动回到「未分组」状态。`}
        confirmLabel="确认删除文件夹"
        danger
        busy={folderBusy}
        onCancel={() => setPendingDeleteFolder(null)}
        onConfirm={() => void handleConfirmDeleteFolder()}
      />
    </div>
  );
}
