import type { MediaRow } from '../../lib/db/database.types';
import { FALLBACK_COVER_URL, resolveMediaUrl } from '../../lib/storage/mediaStorage';
import adminStyles from '../admin/admin.module.css';
import {
  createEmptyEditableBlock,
  type BlockValidationError,
  type EditableBlock,
} from './blockAdapters';
import styles from './editor.module.css';

const BLOCK_TYPE_LABELS: Record<EditableBlock['blockType'], string> = {
  heading: '标题模块',
  text: '正文模块',
  image: '单图模块',
  dual_image: '双图模块',
};

export interface ImagePickRequest {
  label: string;
  currentMediaId: string;
  onPicked: (media: MediaRow | null) => void;
}

interface BlockListEditorProps {
  blocks: EditableBlock[];
  mediaMap: ReadonlyMap<string, MediaRow>;
  errors: readonly BlockValidationError[];
  disabled?: boolean;
  onChange: (next: EditableBlock[]) => void;
  onRequestPickImage: (req: ImagePickRequest) => void;
}

/**
 * 四类正文模块编辑器（标题 / 正文 / 单图 / 双图）
 * 支持新增、删除、内容编辑、上移/下移排序与复用 MediaPickerModal 选图/上传/替换
 */
export function BlockListEditor({
  blocks,
  mediaMap,
  errors,
  disabled = false,
  onChange,
  onRequestPickImage,
}: BlockListEditorProps) {
  const errorMap = new Map(errors.map((e) => [e.clientKey, e.message]));

  const updateBlock = (index: number, updater: (prev: EditableBlock) => EditableBlock) => {
    const next = blocks.slice();
    next[index] = updater(next[index]);
    onChange(next);
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) {
      return;
    }
    const next = blocks.slice();
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChange(next);
  };

  const removeBlock = (index: number) => {
    const next = blocks.slice();
    next.splice(index, 1);
    onChange(next);
  };

  const appendBlock = (type: EditableBlock['blockType']) => {
    onChange([...blocks, createEmptyEditableBlock(type)]);
  };

  const renderMediaThumb = (mediaId: string, alt: string) => {
    const media = mediaMap.get(mediaId);
    const src = media ? resolveMediaUrl(media.thumb_path) : FALLBACK_COVER_URL;
    return (
      <img
        className={styles.slotThumb}
        src={src}
        alt={alt}
        onError={(e) => {
          const img = e.currentTarget;
          if (!img.src.endsWith(FALLBACK_COVER_URL)) {
            img.src = FALLBACK_COVER_URL;
          }
        }}
      />
    );
  };

  return (
    <section className={adminStyles.panel}>
      <h2 className={adminStyles.panelTitle}>
        正文内容模块（共 {blocks.length} 个 · 按顺序展示）
      </h2>

      {blocks.length === 0 ? (
        <div className={adminStyles.emptyText}>
          尚未添加任何正文模块，点击下方按钮添加标题、正文、单图或双图模块。
        </div>
      ) : (
        <div className={adminStyles.itemList}>
          {blocks.map((block, index) => {
            const errMsg = errorMap.get(block._clientKey);
            return (
              <div
                key={block._clientKey}
                data-block-key={block._clientKey}
                className={`${styles.blockCard} ${errMsg ? styles.blockCardError : ''}`}
              >
                <div className={styles.blockHeader}>
                  <span className={styles.blockTypeTag}>
                    #{index + 1} · {BLOCK_TYPE_LABELS[block.blockType]}
                  </span>
                  <div className={adminStyles.btnRow}>
                    <button
                      type="button"
                      className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
                      disabled={disabled || index === 0}
                      aria-label={`上移第 ${index + 1} 个模块`}
                      onClick={() => moveBlock(index, -1)}
                    >
                      上移
                    </button>
                    <button
                      type="button"
                      className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
                      disabled={disabled || index === blocks.length - 1}
                      aria-label={`下移第 ${index + 1} 个模块`}
                      onClick={() => moveBlock(index, 1)}
                    >
                      下移
                    </button>
                    <button
                      type="button"
                      className={`${adminStyles.btnDanger} ${adminStyles.btnSmall}`}
                      disabled={disabled}
                      aria-label={`删除第 ${index + 1} 个模块`}
                      onClick={() => removeBlock(index)}
                    >
                      删除
                    </button>
                  </div>
                </div>

                {errMsg ? (
                  <div className={styles.blockErrorText} role="alert">
                    {errMsg}
                  </div>
                ) : null}

                {block.blockType === 'heading' ? (
                  <div className={adminStyles.formRow2}>
                    <div className={adminStyles.field}>
                      <label className={adminStyles.label}>级别</label>
                      <select
                        className={adminStyles.select}
                        value={block.level}
                        disabled={disabled}
                        onChange={(e) =>
                          updateBlock(index, (prev) =>
                            prev.blockType === 'heading'
                              ? { ...prev, level: Number(e.target.value) === 3 ? 3 : 2 }
                              : prev
                          )
                        }
                      >
                        <option value={2}>章节标题（H2）</option>
                        <option value={3}>小标题（H3）</option>
                      </select>
                    </div>
                    <div className={adminStyles.field}>
                      <label className={adminStyles.label}>标题文字</label>
                      <input
                        className={adminStyles.input}
                        value={block.text}
                        disabled={disabled}
                        placeholder="输入标题内容"
                        onChange={(e) =>
                          updateBlock(index, (prev) =>
                            prev.blockType === 'heading' ? { ...prev, text: e.target.value } : prev
                          )
                        }
                      />
                    </div>
                  </div>
                ) : null}

                {block.blockType === 'text' ? (
                  <div className={adminStyles.field}>
                    <label className={adminStyles.label}>正文段落</label>
                    <textarea
                      className={adminStyles.textarea}
                      style={{ minHeight: 96 }}
                      value={block.content}
                      disabled={disabled}
                      placeholder="写下这一刻的风景、声音与记录…"
                      onChange={(e) =>
                        updateBlock(index, (prev) =>
                          prev.blockType === 'text' ? { ...prev, content: e.target.value } : prev
                        )
                      }
                    />
                  </div>
                ) : null}

                {block.blockType === 'image' ? (
                  <div className={styles.imageSlot}>
                    {renderMediaThumb(block.mediaId, block.caption || '单图预览')}
                    <div className={adminStyles.btnRow}>
                      <button
                        type="button"
                        className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
                        disabled={disabled}
                        onClick={() =>
                          onRequestPickImage({
                            label: `选择第 ${index + 1} 个模块的单图`,
                            currentMediaId: block.mediaId,
                            onPicked: (m) =>
                              updateBlock(index, (prev) =>
                                prev.blockType === 'image'
                                  ? { ...prev, mediaId: m?.id ?? '' }
                                  : prev
                              ),
                          })
                        }
                      >
                        {block.mediaId ? '替换 / 上传图片' : '选择 / 上传图片'}
                      </button>
                      {block.mediaId ? (
                        <span className={adminStyles.itemMeta}>
                          已选：{mediaMap.get(block.mediaId)?.alt_text || `${block.mediaId.slice(0, 8)}…`}
                        </span>
                      ) : null}
                    </div>
                    <div className={adminStyles.formRow2}>
                      <div className={adminStyles.field}>
                        <label className={adminStyles.label}>图片说明（可选）</label>
                        <input
                          className={adminStyles.input}
                          value={block.caption}
                          disabled={disabled}
                          placeholder="如：傍晚的石板阶梯"
                          onChange={(e) =>
                            updateBlock(index, (prev) =>
                              prev.blockType === 'image'
                                ? { ...prev, caption: e.target.value }
                                : prev
                            )
                          }
                        />
                      </div>
                      <div className={adminStyles.field}>
                        <label className={adminStyles.label}>比例（可选，如 3/2）</label>
                        <input
                          className={adminStyles.input}
                          value={block.aspectRatio}
                          disabled={disabled}
                          placeholder="3/2 或 4/3"
                          onChange={(e) =>
                            updateBlock(index, (prev) =>
                              prev.blockType === 'image'
                                ? { ...prev, aspectRatio: e.target.value }
                                : prev
                            )
                          }
                        />
                      </div>
                    </div>
                  </div>
                ) : null}

                {block.blockType === 'dual_image' ? (
                  <div className={styles.imageSlotGrid}>
                    {([0, 1] as const).map((slotIdx) => {
                      const item = block.items[slotIdx];
                      return (
                        <div key={slotIdx} className={styles.imageSlot}>
                          <div className={adminStyles.label}>
                            {slotIdx === 0 ? '左侧图片' : '右侧图片'}
                          </div>
                          {renderMediaThumb(item.mediaId, item.caption || `双图${slotIdx + 1}`)}
                          <button
                            type="button"
                            className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
                            disabled={disabled}
                            onClick={() =>
                              onRequestPickImage({
                                label: `选择第 ${index + 1} 个模块${slotIdx === 0 ? '左侧' : '右侧'}图片`,
                                currentMediaId: item.mediaId,
                                onPicked: (m) =>
                                  updateBlock(index, (prev) => {
                                    if (prev.blockType !== 'dual_image') return prev;
                                    const nextItems: [
                                      typeof prev.items[0],
                                      typeof prev.items[1]
                                    ] = [
                                      { ...prev.items[0] },
                                      { ...prev.items[1] },
                                    ];
                                    nextItems[slotIdx] = {
                                      ...nextItems[slotIdx],
                                      mediaId: m?.id ?? '',
                                    };
                                    return { ...prev, items: nextItems };
                                  }),
                              })
                            }
                          >
                            {item.mediaId ? '替换 / 上传' : '选择 / 上传'}
                          </button>
                          <input
                            className={adminStyles.input}
                            value={item.caption}
                            disabled={disabled}
                            placeholder="图片说明（可选）"
                            onChange={(e) =>
                              updateBlock(index, (prev) => {
                                if (prev.blockType !== 'dual_image') return prev;
                                const nextItems: [
                                  typeof prev.items[0],
                                  typeof prev.items[1]
                                ] = [
                                  { ...prev.items[0] },
                                  { ...prev.items[1] },
                                ];
                                nextItems[slotIdx] = {
                                  ...nextItems[slotIdx],
                                  caption: e.target.value,
                                };
                                return { ...prev, items: nextItems };
                              })
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <div className={styles.addBlockBar} aria-label="添加内容模块">
        <button
          type="button"
          className={adminStyles.btn}
          disabled={disabled}
          onClick={() => appendBlock('heading')}
        >
          + 标题模块
        </button>
        <button
          type="button"
          className={adminStyles.btn}
          disabled={disabled}
          onClick={() => appendBlock('text')}
        >
          + 正文模块
        </button>
        <button
          type="button"
          className={adminStyles.btn}
          disabled={disabled}
          onClick={() => appendBlock('image')}
        >
          + 单图模块
        </button>
        <button
          type="button"
          className={adminStyles.btn}
          disabled={disabled}
          onClick={() => appendBlock('dual_image')}
        >
          + 双图模块
        </button>
      </div>
    </section>
  );
}
