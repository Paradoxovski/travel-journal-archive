/* 编辑器内存块状态与数据库 JSONB / 公开阅读 BlockRenderer 之间的双向转换与校验 */

import type { JournalBlockRow, Json, MediaRow } from '../../lib/db/database.types';
import { FALLBACK_COVER_URL, resolveMediaUrl } from '../../lib/storage/mediaStorage';
import type { SaveJournalBlockInput } from '../../lib/supabase/adminApi';
import type { FlashbackPreset, JournalBlock } from '../../types/blocks';
import {
  DEFAULT_FLASHBACK_FOCUS,
  DEFAULT_FLASHBACK_ZOOM,
  normalizeFlashbackFraming,
} from '../flashback/flashbackFraming';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

let keySeq = 0;
export function createClientKey(prefix = 'blk'): string {
  keySeq += 1;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${keySeq}`;
}

export interface EditableDualImageItem {
  mediaId: string;
  caption: string;
}

export type EditableBlock =
  | {
      _clientKey: string;
      id: string | null;
      blockType: 'heading';
      level: 2 | 3;
      text: string;
    }
  | {
      _clientKey: string;
      id: string | null;
      blockType: 'text';
      content: string;
    }
  | {
      _clientKey: string;
      id: string | null;
      blockType: 'image';
      mediaId: string;
      caption: string;
      aspectRatio: string;
    }
  | {
      _clientKey: string;
      id: string | null;
      blockType: 'dual_image';
      items: [EditableDualImageItem, EditableDualImageItem];
    };

export interface EditableFlashbackItem {
  _clientKey: string;
  mediaId: string;
  caption: string;
  zoom: number;
  focusX: number;
  focusY: number;
}

export interface EditableFlashbackConfig {
  defaultPreset: FlashbackPreset;
  items: EditableFlashbackItem[];
}

export interface BlockValidationError {
  clientKey: string;
  index: number;
  message: string;
}

export function createEmptyEditableBlock(
  blockType: EditableBlock['blockType']
): EditableBlock {
  const _clientKey = createClientKey(blockType);
  switch (blockType) {
    case 'heading':
      return { _clientKey, id: null, blockType: 'heading', level: 2, text: '' };
    case 'text':
      return { _clientKey, id: null, blockType: 'text', content: '' };
    case 'image':
      return {
        _clientKey,
        id: null,
        blockType: 'image',
        mediaId: '',
        caption: '',
        aspectRatio: '',
      };
    case 'dual_image':
      return {
        _clientKey,
        id: null,
        blockType: 'dual_image',
        items: [
          { mediaId: '', caption: '' },
          { mediaId: '', caption: '' },
        ],
      };
  }
}

/** 将数据库 journal_blocks 行转换为编辑器内存态（保留真实 UUID id） */
export function fromDbBlocks(rows: readonly JournalBlockRow[]): EditableBlock[] {
  const sorted = rows.slice().sort((a, b) => a.sort_order - b.sort_order);
  const result: EditableBlock[] = [];

  for (const row of sorted) {
    const p = isRecord(row.payload) ? row.payload : {};
    const _clientKey = createClientKey(row.block_type);

    switch (row.block_type) {
      case 'heading': {
        result.push({
          _clientKey,
          id: row.id,
          blockType: 'heading',
          level: p.level === 3 ? 3 : 2,
          text: typeof p.text === 'string' ? p.text : '',
        });
        break;
      }
      case 'text': {
        result.push({
          _clientKey,
          id: row.id,
          blockType: 'text',
          content: typeof p.content === 'string' ? p.content : '',
        });
        break;
      }
      case 'image': {
        result.push({
          _clientKey,
          id: row.id,
          blockType: 'image',
          mediaId: typeof p.media_id === 'string' ? p.media_id : '',
          caption: typeof p.caption === 'string' ? p.caption : '',
          aspectRatio: typeof p.aspect_ratio === 'string' ? p.aspect_ratio : '',
        });
        break;
      }
      case 'dual_image': {
        const rawItems = Array.isArray(p.items) ? p.items : [];
        const first = isRecord(rawItems[0]) ? rawItems[0] : {};
        const second = isRecord(rawItems[1]) ? rawItems[1] : {};
        result.push({
          _clientKey,
          id: row.id,
          blockType: 'dual_image',
          items: [
            {
              mediaId: typeof first.media_id === 'string' ? first.media_id : '',
              caption: typeof first.caption === 'string' ? first.caption : '',
            },
            {
              mediaId: typeof second.media_id === 'string' ? second.media_id : '',
              caption: typeof second.caption === 'string' ? second.caption : '',
            },
          ],
        });
        break;
      }
    }
  }

  return result;
}

/**
 * 提交前严格校验 4 类 Block 结构，返回全部出错块的 _clientKey 与中文提示
 * 对齐数据库 chk_journal_blocks_payload_valid 约束
 */
export function validateEditableBlocks(blocks: readonly EditableBlock[]): BlockValidationError[] {
  const errors: BlockValidationError[] = [];

  blocks.forEach((block, index) => {
    const label = `第 ${index + 1} 个模块`;
    switch (block.blockType) {
      case 'heading': {
        if (block.level !== 2 && block.level !== 3) {
          errors.push({
            clientKey: block._clientKey,
            index,
            message: `${label}（标题）：标题级别仅支持 H2 或 H3。`,
          });
        } else if (!block.text.trim()) {
          errors.push({
            clientKey: block._clientKey,
            index,
            message: `${label}（标题）：请填写非空标题文字。`,
          });
        }
        break;
      }
      case 'text': {
        if (!block.content.trim()) {
          errors.push({
            clientKey: block._clientKey,
            index,
            message: `${label}（正文）：请填写非空正文段落。`,
          });
        }
        break;
      }
      case 'image': {
        if (!isValidUuid(block.mediaId)) {
          errors.push({
            clientKey: block._clientKey,
            index,
            message: `${label}（单图）：请选择或上传 1 张有效图片。`,
          });
        }
        break;
      }
      case 'dual_image': {
        const leftOk = isValidUuid(block.items[0]?.mediaId);
        const rightOk = isValidUuid(block.items[1]?.mediaId);
        if (!leftOk || !rightOk) {
          errors.push({
            clientKey: block._clientKey,
            index,
            message: `${label}（双图）：双图模块必须选满左右 2 张有效图片。`,
          });
        }
        break;
      }
    }
  });

  return errors;
}

/** 转为可写入数据库 public.journal_blocks 的有序 payload 列表 */
export function toDbBlockInputs(blocks: readonly EditableBlock[]): SaveJournalBlockInput[] {
  return blocks.map((block) => {
    switch (block.blockType) {
      case 'heading':
        return {
          id: block.id,
          block_type: 'heading',
          payload: {
            level: block.level,
            text: block.text.trim(),
          },
        };
      case 'text':
        return {
          id: block.id,
          block_type: 'text',
          payload: {
            content: block.content.trim(),
          },
        };
      case 'image': {
        const payload: { [key: string]: Json | undefined } = {
          media_id: block.mediaId,
        };
        if (block.caption.trim()) {
          payload.caption = block.caption.trim();
        }
        if (block.aspectRatio.trim()) {
          payload.aspect_ratio = block.aspectRatio.trim();
        }
        return {
          id: block.id,
          block_type: 'image',
          payload,
        };
      }
      case 'dual_image': {
        return {
          id: block.id,
          block_type: 'dual_image',
          payload: {
            items: block.items.map((item) => {
              const entry: { [key: string]: Json | undefined } = {
                media_id: item.mediaId,
              };
              if (item.caption.trim()) {
                entry.caption = item.caption.trim();
              }
              return entry;
            }),
          },
        };
      }
    }
  });
}

/**
 * 转为只读 JournalBlock[]，直接喂给公开阅读页共用的 <BlockRenderer /> 实现所见即所得实时预览
 */
export function toPreviewBlocks(
  blocks: readonly EditableBlock[],
  mediaMap: ReadonlyMap<string, Pick<MediaRow, 'storage_path' | 'thumb_path'>>,
  resolveUrl: (relativePath: string | null | undefined) => string = resolveMediaUrl
): JournalBlock[] {
  return blocks.map((block, idx): JournalBlock => {
    const sortOrder = idx + 1;
    const id = block.id ?? block._clientKey;

    switch (block.blockType) {
      case 'heading':
        return {
          id,
          sortOrder,
          blockType: 'heading',
          payload: {
            level: block.level,
            text: block.text,
          },
        };
      case 'text':
        return {
          id,
          sortOrder,
          blockType: 'text',
          payload: {
            content: block.content,
          },
        };
      case 'image': {
        const m = mediaMap.get(block.mediaId);
        return {
          id,
          sortOrder,
          blockType: 'image',
          payload: {
            mediaId: block.mediaId,
            url: m ? resolveUrl(m.storage_path) : FALLBACK_COVER_URL,
            caption: block.caption.trim() || undefined,
            aspectRatio: block.aspectRatio.trim() || undefined,
          },
        };
      }
      case 'dual_image': {
        const left = block.items[0];
        const right = block.items[1];
        const leftM = mediaMap.get(left.mediaId);
        const rightM = mediaMap.get(right.mediaId);
        return {
          id,
          sortOrder,
          blockType: 'dual_image',
          payload: {
            items: [
              {
                mediaId: left.mediaId || `${id}-left`,
                url: leftM ? resolveUrl(leftM.storage_path) : FALLBACK_COVER_URL,
                caption: left.caption.trim() || undefined,
              },
              {
                mediaId: right.mediaId || `${id}-right`,
                url: rightM ? resolveUrl(rightM.storage_path) : FALLBACK_COVER_URL,
                caption: right.caption.trim() || undefined,
              },
            ],
          },
        };
      }
    }
  });
}

export function fromDbFlashbackConfig(raw: Json | null | undefined): EditableFlashbackConfig {
  if (!isRecord(raw)) {
    return { defaultPreset: 'cinema', items: [] };
  }
  const presetRaw = raw.default_preset;
  const defaultPreset: FlashbackPreset =
    presetRaw === 'slow' || presetRaw === 'fast' || presetRaw === 'cinema'
      ? presetRaw
      : 'cinema';

  const items: EditableFlashbackItem[] = [];
  if (Array.isArray(raw.items)) {
    for (const item of raw.items) {
      if (!isRecord(item)) continue;
      const framing = normalizeFlashbackFraming({
        zoom: item.zoom,
        focusX: item.focus_x,
        focusY: item.focus_y,
      });
      items.push({
        _clientKey: createClientKey('fb'),
        mediaId: typeof item.media_id === 'string' ? item.media_id : '',
        caption: typeof item.caption === 'string' ? item.caption : '',
        zoom: framing.zoom,
        focusX: framing.focusX,
        focusY: framing.focusY,
      });
    }
  }

  return { defaultPreset, items };
}

export function toDbFlashbackConfig(config: EditableFlashbackConfig): {
  json: Json;
  error: string | null;
} {
  for (let i = 0; i < config.items.length; i++) {
    if (!isValidUuid(config.items[i].mediaId)) {
      return {
        json: {},
        error: `闪回配置第 ${i + 1} 项未选择有效图片。`,
      };
    }
  }

  if (config.items.length === 0) {
    return {
      json: { default_preset: config.defaultPreset },
      error: null,
    };
  }

  return {
    json: {
      default_preset: config.defaultPreset,
      items: config.items.map((item) => {
        const entry: { [key: string]: Json | undefined } = { media_id: item.mediaId };
        if (item.caption.trim()) {
          entry.caption = item.caption.trim();
        }
        if (item.zoom !== DEFAULT_FLASHBACK_ZOOM) {
          entry.zoom = item.zoom;
        }
        if (item.focusX !== DEFAULT_FLASHBACK_FOCUS) {
          entry.focus_x = item.focusX;
        }
        if (item.focusY !== DEFAULT_FLASHBACK_FOCUS) {
          entry.focus_y = item.focusY;
        }
        return entry;
      }),
    },
    error: null,
  };
}
