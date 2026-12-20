import type { MediaRow } from '../../lib/db/database.types';
import { FALLBACK_COVER_URL, resolveMediaUrl } from '../../lib/storage/mediaStorage';
import type { FlashbackPreset } from '../../types/blocks';
import adminStyles from '../admin/admin.module.css';
import { createClientKey, type EditableFlashbackConfig } from './blockAdapters';
import type { ImagePickRequest } from './BlockListEditor';
import styles from './editor.module.css';

interface FlashbackConfigPanelProps {
  value: EditableFlashbackConfig;
  mediaMap: ReadonlyMap<string, MediaRow>;
  disabled?: boolean;
  onChange: (next: EditableFlashbackConfig) => void;
  onRequestPickImage: (req: ImagePickRequest) => void;
}

/**
 * 手记级 flashback_config 独立元数据配置面板（仅 node_type = 'special' 时展示）
 * 注意：绝不把闪回做成第 5 种正文 Block；动态闪回播放动画属于阶段 4 交付
 */
export function FlashbackConfigPanel({
  value,
  mediaMap,
  disabled = false,
  onChange,
  onRequestPickImage,
}: FlashbackConfigPanelProps) {
  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= value.items.length) return;
    const nextItems = value.items.slice();
    const [moved] = nextItems.splice(index, 1);
    nextItems.splice(target, 0, moved);
    onChange({ ...value, items: nextItems });
  };

  return (
    <section className={adminStyles.panel}>
      <h2 className={adminStyles.panelTitle}>特殊记忆闪回配置（手记级元数据）</h2>
      <p className={adminStyles.itemMeta} style={{ marginTop: -4, marginBottom: 12 }}>
        仅配置节奏预设与关联照片清单（播放动效将在阶段 4 接入）。
      </p>

      <div className={adminStyles.field} style={{ marginBottom: 12, maxWidth: 260 }}>
        <label className={adminStyles.label} htmlFor="fb-preset">
          默认节奏预设
        </label>
        <select
          id="fb-preset"
          className={adminStyles.select}
          value={value.defaultPreset}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              ...value,
              defaultPreset: e.target.value as FlashbackPreset,
            })
          }
        >
          <option value="slow">舒缓（slow）</option>
          <option value="cinema">电影感（cinema）</option>
          <option value="fast">轻快（fast）</option>
        </select>
      </div>

      {value.items.length === 0 ? (
        <div className={adminStyles.emptyText} style={{ padding: '6px 0 10px' }}>
          尚未配置闪回图片（留空不影响正常发布与阅读）。
        </div>
      ) : (
        <div className={adminStyles.itemList} style={{ marginBottom: 10 }}>
          {value.items.map((item, idx) => {
            const media = mediaMap.get(item.mediaId);
            return (
              <div key={item._clientKey} className={adminStyles.itemCard}>
                <img
                  src={media ? resolveMediaUrl(media.thumb_path) : FALLBACK_COVER_URL}
                  alt={item.caption || `闪回图 ${idx + 1}`}
                  style={{
                    width: 64,
                    height: 44,
                    objectFit: 'cover',
                    borderRadius: 6,
                    border: '1px solid #e4dac9',
                  }}
                />
                <div className={adminStyles.itemMain}>
                  <input
                    className={adminStyles.input}
                    value={item.caption}
                    disabled={disabled}
                    placeholder="闪回配文（可选）"
                    onChange={(e) => {
                      const nextItems = value.items.slice();
                      nextItems[idx] = { ...nextItems[idx], caption: e.target.value };
                      onChange({ ...value, items: nextItems });
                    }}
                  />
                </div>
                <div className={adminStyles.btnRow}>
                  <button
                    type="button"
                    className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
                    disabled={disabled || idx === 0}
                    onClick={() => moveItem(idx, -1)}
                  >
                    上移
                  </button>
                  <button
                    type="button"
                    className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
                    disabled={disabled || idx === value.items.length - 1}
                    onClick={() => moveItem(idx, 1)}
                  >
                    下移
                  </button>
                  <button
                    type="button"
                    className={`${adminStyles.btnDanger} ${adminStyles.btnSmall}`}
                    disabled={disabled}
                    onClick={() =>
                      onChange({
                        ...value,
                        items: value.items.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    移除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className={styles.addBlockBar}>
        <button
          type="button"
          className={adminStyles.btn}
          disabled={disabled}
          onClick={() =>
            onRequestPickImage({
              label: '添加闪回图片',
              currentMediaId: '',
              onPicked: (m) => {
                if (!m) return;
                onChange({
                  ...value,
                  items: [
                    ...value.items,
                    { _clientKey: createClientKey('fb'), mediaId: m.id, caption: '' },
                  ],
                });
              },
            })
          }
        >
          + 添加闪回图片
        </button>
      </div>
    </section>
  );
}
