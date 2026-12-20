/* 阶段 0 / 1 / 3 同构正文块与手记级闪回元数据契约（严格对齐 DATABASE_SCHEMA_v1.1.1 第 5 节） */

export interface HeadingBlockPayload {
  level: 2 | 3;
  text: string;
}

export interface TextBlockPayload {
  content: string;
}

export interface ImageBlockPayload {
  mediaId: string;
  url: string;
  caption?: string;
  aspectRatio?: string;
}

export interface DualImageItem {
  mediaId: string;
  url: string;
  caption?: string;
}

export interface DualImageBlockPayload {
  items: [DualImageItem, DualImageItem];
}

export type JournalBlock =
  | {
      id: string;
      sortOrder: number;
      blockType: 'heading';
      payload: HeadingBlockPayload;
    }
  | {
      id: string;
      sortOrder: number;
      blockType: 'text';
      payload: TextBlockPayload;
    }
  | {
      id: string;
      sortOrder: number;
      blockType: 'image';
      payload: ImageBlockPayload;
    }
  | {
      id: string;
      sortOrder: number;
      blockType: 'dual_image';
      payload: DualImageBlockPayload;
    };

export type FlashbackPreset = 'slow' | 'cinema' | 'fast';

export interface FlashbackMediaItem {
  mediaId: string;
  url: string;
  caption?: string;
}

export interface FlashbackConfig {
  defaultPreset?: FlashbackPreset;
  items?: FlashbackMediaItem[];
}
