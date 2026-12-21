import { useEffect, useMemo, useRef, useState } from 'react';
import type { MediaFolderRow, MediaRow } from '../../lib/db/database.types';
import { resolveMediaUrl } from '../../lib/storage/mediaStorage';
import { listAdminMedia, listMediaFolders } from '../../lib/supabase/adminApi';
import styles from '../admin/admin.module.css';
import { buildFolderTree, computeSubtreeMediaCounts } from './folderTree';
import { useMediaUpload } from './useMediaUpload';

interface MediaPickerModalProps {
  open: boolean;
  selectedId: string | null;
  title?: string;
  onSelect: (media: MediaRow | null) => void;
  onMediaAdded?: (media: MediaRow) => void;
  onClose: () => void;
}

/**
 * 供封面、正文块（单图/双图）与闪回配置复用的媒体库选择弹窗
 * 内置复用 Phase 2 的 useMediaUpload，支持直接上传新图片并立即选中
 */
export function MediaPickerModal({
  open,
  selectedId,
  title = '从媒体库选择图片',
  onSelect,
  onMediaAdded,
  onClose,
}: MediaPickerModalProps) {
  const [items, setItems] = useState<MediaRow[]>([]);
  const [folders, setFolders] = useState<MediaFolderRow[]>([]);
  const [folderFilter, setFolderFilter] = useState<string>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [altText, setAltText] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const upload = useMediaUpload((newRow) => {
    setItems((prev) => [newRow, ...prev]);
    setAltText('');
    if (fileRef.current) {
      fileRef.current.value = '';
    }
    onMediaAdded?.(newRow);
    onSelect(newRow);
    onClose();
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      listAdminMedia(),
      listMediaFolders().catch(() => [] as MediaFolderRow[]),
    ])
      .then(([rows, folderRows]) => {
        if (!cancelled) {
          setItems(rows);
          setFolders(folderRows);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '读取媒体库失败');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);
  const subtreeCounts = useMemo(() => {
    const direct = new Map<string, number>();
    for (const item of items) {
      if (item.folder_id) {
        direct.set(item.folder_id, (direct.get(item.folder_id) ?? 0) + 1);
      }
    }
    return computeSubtreeMediaCounts(folderTree, direct);
  }, [folderTree, items]);

  if (!open) {
    return null;
  }

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !upload.uploading) {
          onClose();
        }
      }}
    >
      <div className={styles.modalCard} role="dialog" aria-modal="true" aria-label={title}>
        <div className={styles.pageHeader} style={{ marginBottom: 4 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            {title}
          </h2>
          <div className={styles.btnRow}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSmall}`}
              disabled={upload.uploading}
              onClick={() => {
                onSelect(null);
                onClose();
              }}
            >
              清除选择
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSmall}`}
              disabled={upload.uploading}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </div>

        {/* 快捷上传新图片（直接复用 Phase 2 上传与去 EXIF 压缩管线） */}
        <div className={styles.subBox} style={{ marginTop: 8 }}>
          <div className={styles.formRow2} style={{ alignItems: 'end' }}>
            <div className={styles.field}>
              <label className={styles.label}>直接上传新图片（可选说明）</label>
              <input
                type="text"
                className={styles.input}
                value={altText}
                disabled={upload.uploading}
                placeholder="图片 alt 说明"
                onChange={(e) => setAltText(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>选择 JPEG / PNG / WebP</label>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={upload.uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    void upload.uploadFile(f, altText);
                  }
                }}
              />
            </div>
          </div>
          {upload.progressText ? (
            <div className={styles.itemMeta} style={{ marginTop: 6 }}>
              {upload.progressText}
            </div>
          ) : null}
          {upload.error ? (
            <div className={styles.noticeError} style={{ marginTop: 8, marginBottom: 0 }}>
              {upload.error}
            </div>
          ) : null}
        </div>

        {folders.length > 0 ? (
          <div className={styles.btnRow} style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <button
              type="button"
              className={`${folderFilter === 'all' ? styles.btnPrimary : styles.btn} ${styles.btnSmall}`}
              onClick={() => setFolderFilter('all')}
            >
              全部 ({items.length})
            </button>
            <button
              type="button"
              className={`${folderFilter === 'ungrouped' ? styles.btnPrimary : styles.btn} ${styles.btnSmall}`}
              onClick={() => setFolderFilter('ungrouped')}
            >
              未分组 ({items.filter((i) => !i.folder_id).length})
            </button>
            {folderTree.flatNodes.map((node) => (
              <button
                key={node.folder.id}
                type="button"
                className={`${folderFilter === node.folder.id ? styles.btnPrimary : styles.btn} ${styles.btnSmall}`}
                onClick={() => setFolderFilter(node.folder.id)}
              >
                {node.pathLabel} ({subtreeCounts.get(node.folder.id) ?? 0})
              </button>
            ))}
          </div>
        ) : null}

        <div className={styles.modalScroll}>
          {loading ? (
            <div className={styles.emptyText}>正在读取媒体库…</div>
          ) : error ? (
            <div className={styles.noticeError}>{error}</div>
          ) : items.length === 0 ? (
            <div className={styles.emptyText}>媒体库暂无图片，可直接在上方上传。</div>
          ) : (
            <div className={styles.mediaGrid}>
              {items
                .filter((item) => {
                  if (folderFilter === 'all') return true;
                  if (folderFilter === 'ungrouped') return !item.folder_id;
                  const node = folderTree.nodeById.get(folderFilter);
                  if (node) {
                    return Boolean(item.folder_id && node.subtreeIds.has(item.folder_id));
                  }
                  return item.folder_id === folderFilter;
                })
                .map((item) => {
                const isSelected = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={styles.mediaCard}
                    style={{
                      textAlign: 'left',
                      cursor: 'pointer',
                      padding: 0,
                      borderColor: isSelected ? 'var(--rust)' : '#e4dac9',
                      borderWidth: isSelected ? 2 : 1,
                    }}
                    onClick={() => {
                      onSelect(item);
                      onClose();
                    }}
                  >
                    <img
                      className={styles.mediaThumb}
                      src={resolveMediaUrl(item.thumb_path)}
                      alt={item.alt_text ?? item.storage_path}
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.src.endsWith('/fallback-cover.svg')) {
                          img.src = '/fallback-cover.svg';
                        }
                      }}
                    />
                    <div className={styles.mediaBody}>
                      <div className={styles.itemTitle} style={{ fontSize: 12.5 }}>
                        {item.alt_text || '未命名图片'}
                      </div>
                      <div className={styles.mediaPath}>{item.storage_path}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
