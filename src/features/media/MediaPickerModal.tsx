import { useEffect, useState } from 'react';
import type { MediaRow } from '../../lib/db/database.types';
import { resolveMediaUrl } from '../../lib/storage/mediaStorage';
import { listAdminMedia } from '../../lib/supabase/adminApi';
import styles from '../admin/admin.module.css';

interface MediaPickerModalProps {
  open: boolean;
  selectedId: string | null;
  onSelect: (media: MediaRow | null) => void;
  onClose: () => void;
}

/**
 * 供封面、正文块与闪回配置复用的媒体库选择弹窗
 */
export function MediaPickerModal({
  open,
  selectedId,
  onSelect,
  onClose,
}: MediaPickerModalProps) {
  const [items, setItems] = useState<MediaRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    listAdminMedia()
      .then((rows) => {
        if (!cancelled) {
          setItems(rows);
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

  if (!open) {
    return null;
  }

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className={styles.modalCard} role="dialog" aria-modal="true" aria-label="选择媒体图片">
        <div className={styles.pageHeader} style={{ marginBottom: 4 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            从媒体库选择封面
          </h2>
          <div className={styles.btnRow}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSmall}`}
              onClick={() => {
                onSelect(null);
                onClose();
              }}
            >
              清除封面
            </button>
            <button type="button" className={`${styles.btn} ${styles.btnSmall}`} onClick={onClose}>
              关闭
            </button>
          </div>
        </div>

        <div className={styles.modalScroll}>
          {loading ? (
            <div className={styles.emptyText}>正在读取媒体库…</div>
          ) : error ? (
            <div className={styles.noticeError}>{error}</div>
          ) : items.length === 0 ? (
            <div className={styles.emptyText}>媒体库暂无图片，请先前往「媒体库」上传图片。</div>
          ) : (
            <div className={styles.mediaGrid}>
              {items.map((item) => {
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
