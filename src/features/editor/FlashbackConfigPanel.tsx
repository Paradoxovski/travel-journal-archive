import { useMemo, useState } from 'react';
import { FlashbackOverlay } from '../flashback/FlashbackOverlay';
import {
  DEFAULT_FLASHBACK_FOCUS,
  DEFAULT_FLASHBACK_ZOOM,
  MAX_FLASHBACK_ZOOM,
  MIN_FLASHBACK_ZOOM,
  clampFlashbackFocus,
  clampFlashbackZoom,
  type FlashbackFraming,
} from '../flashback/flashbackFraming';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { FlashbackConfig, FlashbackPreset } from '../../types/blocks';
import type { MediaRow } from '../../lib/db/database.types';
import { FALLBACK_COVER_URL, resolveMediaUrl } from '../../lib/storage/mediaStorage';
import adminStyles from '../admin/admin.module.css';
import {
  createClientKey,
  type EditableFlashbackConfig,
  type EditableFlashbackItem,
} from './blockAdapters';
import type { ImagePickRequest } from './BlockListEditor';
import styles from './editor.module.css';

interface FlashbackConfigPanelProps {
  value: EditableFlashbackConfig;
  mediaMap: ReadonlyMap<string, MediaRow>;
  journalTitle: string;
  travelDate: string;
  locationLabel?: string | null;
  disabled?: boolean;
  onChange: (next: EditableFlashbackConfig) => void;
  onRequestPickImage: (req: ImagePickRequest) => void;
}

/**
 * Special 手记级闪回编辑面板：
 * 逐帧调整全屏取景（放大 / 横向 / 纵向），并可随时打开与正式播放同款的全屏预览实时调参。
 */
export function FlashbackConfigPanel({
  value,
  mediaMap,
  journalTitle,
  travelDate,
  locationLabel = null,
  disabled = false,
  onChange,
  onRequestPickImage,
}: FlashbackConfigPanelProps) {
  const reducedMotion = useReducedMotion();
  const [previewOpen, setPreviewOpen] = useState(false);

  const updateItem = (
    index: number,
    patch: Partial<EditableFlashbackItem>
  ) => {
    const nextItems = value.items.slice();
    nextItems[index] = { ...nextItems[index], ...patch };
    onChange({ ...value, items: nextItems });
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= value.items.length) return;
    const nextItems = value.items.slice();
    const [moved] = nextItems.splice(index, 1);
    nextItems.splice(target, 0, moved);
    onChange({ ...value, items: nextItems });
  };

  const previewConfig = useMemo<FlashbackConfig>(
    () => ({
      defaultPreset: value.defaultPreset,
      items: value.items.map((item) => {
        const media = mediaMap.get(item.mediaId);
        return {
          mediaId: item.mediaId,
          url: media ? resolveMediaUrl(media.storage_path) : FALLBACK_COVER_URL,
          caption: item.caption.trim() || undefined,
          zoom: item.zoom,
          focusX: item.focusX,
          focusY: item.focusY,
        };
      }),
    }),
    [value, mediaMap]
  );

  const updateFraming = (
    itemIndex: number,
    patch: Partial<FlashbackFraming>
  ) => {
    if (!value.items[itemIndex]) return;
    const nextPatch: Partial<EditableFlashbackItem> = {};
    if (patch.zoom !== undefined) nextPatch.zoom = clampFlashbackZoom(patch.zoom);
    if (patch.focusX !== undefined) nextPatch.focusX = clampFlashbackFocus(patch.focusX);
    if (patch.focusY !== undefined) nextPatch.focusY = clampFlashbackFocus(patch.focusY);
    updateItem(itemIndex, nextPatch);
  };

  return (
    <section className={adminStyles.panel}>
      <div className={styles.flashbackPanelHead}>
        <div>
          <h2 className={adminStyles.panelTitle} style={{ marginBottom: 4 }}>
            特殊记忆 · 全屏闪回
          </h2>
          <p className={adminStyles.itemMeta} style={{ margin: 0 }}>
            正式浏览时图片铺满整个屏幕，只保留左上的记忆标题与右上的幕数/跳过。下面的取景设置只生效于本手记的闪回。
          </p>
        </div>
        <button
          type="button"
          className={`${adminStyles.btnPrimary} ${adminStyles.btnSmall}`}
          disabled={disabled || value.items.length === 0}
          onClick={() => setPreviewOpen(true)}
          data-testid="flashback-open-preview"
        >
          预览闪回
        </button>
      </div>

      <div className={styles.flashbackPresetRow}>
        <div className={adminStyles.field}>
          <label className={adminStyles.label} htmlFor="fb-preset">
            默认播放节奏
          </label>
          <select
            id="fb-preset"
            className={adminStyles.select}
            value={value.defaultPreset}
            disabled={disabled}
            onChange={(event) =>
              onChange({
                ...value,
                defaultPreset: event.target.value as FlashbackPreset,
              })
            }
          >
            <option value="slow">舒缓（slow）</option>
            <option value="cinema">电影感（cinema）</option>
            <option value="fast">轻快（fast）</option>
          </select>
        </div>
        <p className={styles.flashbackPresetHint}>
          点击「预览闪回」可在全屏中播放并实时调整每一幕的放大倍率与取景位置；关闭预览后保存手记即可生效。
        </p>
      </div>

      {value.items.length === 0 ? (
        <div className={adminStyles.emptyText} style={{ padding: '6px 0 10px' }}>
          尚未配置闪回图片（留空不影响正常发布与阅读）。
        </div>
      ) : (
        <div className={adminStyles.itemList} style={{ marginBottom: 10 }}>
          {value.items.map((item, idx) => {
            const media = mediaMap.get(item.mediaId);
            const zoom = clampFlashbackZoom(item.zoom ?? DEFAULT_FLASHBACK_ZOOM);
            const focusX = clampFlashbackFocus(item.focusX ?? DEFAULT_FLASHBACK_FOCUS);
            const focusY = clampFlashbackFocus(item.focusY ?? DEFAULT_FLASHBACK_FOCUS);
            return (
              <div
                key={item._clientKey}
                className={`${adminStyles.itemCard} ${styles.flashbackItemCard}`}
                data-testid={`flashback-item-${idx}`}
              >
                <img
                  src={media ? resolveMediaUrl(media.thumb_path) : FALLBACK_COVER_URL}
                  alt={item.caption || `闪回图 ${idx + 1}`}
                  className={styles.flashbackThumb}
                />
                <div className={adminStyles.itemMain}>
                  <div className={styles.flashbackItemTitle}>第 {idx + 1} 幕</div>
                  <input
                    className={adminStyles.input}
                    value={item.caption}
                    disabled={disabled}
                    placeholder="闪回配文（仅编辑备注，正式全屏画面不显示文字）"
                    onChange={(event) =>
                      updateItem(idx, { caption: event.target.value })
                    }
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

                <div className={styles.flashbackFramingGrid}>
                  <label className={styles.flashbackRange}>
                    <span>画面放大</span>
                    <input
                      type="range"
                      min={MIN_FLASHBACK_ZOOM}
                      max={MAX_FLASHBACK_ZOOM}
                      step={0.05}
                      value={zoom}
                      disabled={disabled}
                      onChange={(event) =>
                        updateItem(idx, { zoom: clampFlashbackZoom(event.target.value) })
                      }
                      data-testid={`flashback-zoom-${idx}`}
                    />
                    <output>{zoom.toFixed(2)}×</output>
                  </label>
                  <label className={styles.flashbackRange}>
                    <span>横向取景</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={focusX}
                      disabled={disabled}
                      onChange={(event) =>
                        updateItem(idx, { focusX: clampFlashbackFocus(event.target.value) })
                      }
                      data-testid={`flashback-focus-x-${idx}`}
                    />
                    <output>{focusX}%</output>
                  </label>
                  <label className={styles.flashbackRange}>
                    <span>纵向取景</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={focusY}
                      disabled={disabled}
                      onChange={(event) =>
                        updateItem(idx, { focusY: clampFlashbackFocus(event.target.value) })
                      }
                      data-testid={`flashback-focus-y-${idx}`}
                    />
                    <output>{focusY}%</output>
                  </label>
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
                    {
                      _clientKey: createClientKey('fb'),
                      mediaId: m.id,
                      caption: '',
                      zoom: DEFAULT_FLASHBACK_ZOOM,
                      focusX: DEFAULT_FLASHBACK_FOCUS,
                      focusY: DEFAULT_FLASHBACK_FOCUS,
                    },
                  ],
                });
              },
            })
          }
        >
          + 添加闪回图片
        </button>
      </div>

      {previewOpen ? (
        <FlashbackOverlay
          title={journalTitle.trim() || '未命名手记'}
          travelDate={travelDate}
          locationLabel={locationLabel}
          config={previewConfig}
          reducedMotion={reducedMotion}
          editorMode
          onFramingChange={updateFraming}
          onPresetChange={(preset) => onChange({ ...value, defaultPreset: preset })}
          onComplete={() => setPreviewOpen(false)}
        />
      ) : null}
    </section>
  );
}
