/* 编辑器本地崩溃恢复快照存储（IndexedDB · 仅作防丢失保障，绝不替代云端数据库） */

import type { SelectedLocationLink } from '../admin/JournalLocationsPicker';
import type { JournalNodeType, JournalStatus, PermissionStatus } from '../../lib/db/database.types';
import type { AuthorDisplayMode } from '../../types/domain';
import type { EditableBlock, EditableFlashbackConfig } from './blockAdapters';

export interface JournalEditorFormDraft {
  title: string;
  slug: string;
  subtitle: string;
  excerpt: string;
  travelDate: string;
  tripId: string;
  nodeType: JournalNodeType;
  status: JournalStatus;
  permissionStatus: PermissionStatus;
  permissionNote: string;
  authorName: string;
  authorNickname: string;
  authorDisplayMode: AuthorDisplayMode;
  contributorNote: string;
  coverMediaId: string | null;
  locationLinks: SelectedLocationLink[];
  flashbackConfig: EditableFlashbackConfig;
}

export interface JournalCrashSnapshot {
  /** 主键：public.journals.id（不同手记严格隔离，绝不串用） */
  journalId: string;
  /** 本地快照保存时间（ISO 字符串） */
  savedAt: string;
  /** 创建此快照时所基于的云端 journals.updated_at（用于防旧快照静默覆盖新云端内容） */
  baseCloudUpdatedAt: string;
  form: JournalEditorFormDraft;
  blocks: EditableBlock[];
}

export type SnapshotComparisonResult = 'local_newer' | 'cloud_newer';

function canonicalizeForm(form: JournalEditorFormDraft) {
  return {
    title: form.title,
    slug: form.slug,
    subtitle: form.subtitle,
    excerpt: form.excerpt,
    travelDate: form.travelDate,
    tripId: form.tripId,
    nodeType: form.nodeType,
    status: form.status,
    permissionStatus: form.permissionStatus,
    permissionNote: form.permissionNote,
    authorName: form.authorName,
    authorNickname: form.authorNickname,
    authorDisplayMode: form.authorDisplayMode,
    contributorNote: form.contributorNote,
    coverMediaId: form.coverMediaId,
    locationLinks: form.locationLinks
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order || a.location_id.localeCompare(b.location_id))
      .map((l) => ({
        location_id: l.location_id,
        is_primary: Boolean(l.is_primary),
        sort_order: l.sort_order,
      })),
    flashbackConfig: {
      defaultPreset: form.flashbackConfig?.defaultPreset ?? 'cinema',
      items: (form.flashbackConfig?.items ?? []).map((item) => ({
        mediaId: item.mediaId,
        caption: item.caption,
      })),
    },
  };
}

function canonicalizeBlocks(blocks: readonly EditableBlock[]) {
  return blocks.map((b) => {
    switch (b.blockType) {
      case 'heading':
        return { blockType: 'heading', level: b.level, text: b.text };
      case 'text':
        return { blockType: 'text', content: b.content };
      case 'image':
        return {
          blockType: 'image',
          mediaId: b.mediaId,
          caption: b.caption,
          aspectRatio: b.aspectRatio,
        };
      case 'dual_image':
        return {
          blockType: 'dual_image',
          items: [
            { mediaId: b.items[0]?.mediaId ?? '', caption: b.items[0]?.caption ?? '' },
            { mediaId: b.items[1]?.mediaId ?? '', caption: b.items[1]?.caption ?? '' },
          ],
        };
    }
  });
}

/**
 * 对比本地快照与云端当前内容是否存在实质差异（忽略临时 _clientKey 与数据库内部 id）
 * 用于避免「无实际差异仍重复弹出恢复提示」
 */
export function hasMeaningfulSnapshotDiff(
  snapshotForm: JournalEditorFormDraft,
  snapshotBlocks: readonly EditableBlock[],
  cloudForm: JournalEditorFormDraft,
  cloudBlocks: readonly EditableBlock[]
): boolean {
  const localSig = JSON.stringify({
    form: canonicalizeForm(snapshotForm),
    blocks: canonicalizeBlocks(snapshotBlocks),
  });
  const cloudSig = JSON.stringify({
    form: canonicalizeForm(cloudForm),
    blocks: canonicalizeBlocks(cloudBlocks),
  });
  return localSig !== cloudSig;
}

/**
 * 对比本地崩溃快照与云端最新 updated_at：
 * - 若云端更新时间晚于快照所基于的 baseCloudUpdatedAt，返回 'cloud_newer'（强制警示，绝不静默覆盖）
 * - 否则返回 'local_newer'（提示管理员选择恢复或丢弃）
 */
export function compareSnapshotWithCloud(
  snapshot: Pick<JournalCrashSnapshot, 'baseCloudUpdatedAt'>,
  cloudUpdatedAt: string
): SnapshotComparisonResult {
  const baseMs = Date.parse(snapshot.baseCloudUpdatedAt);
  const cloudMs = Date.parse(cloudUpdatedAt);
  if (Number.isFinite(baseMs) && Number.isFinite(cloudMs)) {
    return cloudMs > baseMs ? 'cloud_newer' : 'local_newer';
  }
  return cloudUpdatedAt !== snapshot.baseCloudUpdatedAt ? 'cloud_newer' : 'local_newer';
}

export interface CrashRecoveryStore {
  get(journalId: string): Promise<JournalCrashSnapshot | null>;
  put(snapshot: JournalCrashSnapshot): Promise<void>;
  /** 利用已缓存连接同步发起 IndexedDB put 事务（供 pagehide / beforeunload 紧急落盘） */
  putImmediate?(snapshot: JournalCrashSnapshot): void;
  remove(journalId: string): Promise<void>;
}

const DB_NAME = 'tja_journal_editor_recovery_db';
const DB_VERSION = 1;
const STORE_NAME = 'editor_drafts';

let cachedDb: IDBDatabase | null = null;

function openRecoveryDb(): Promise<IDBDatabase> {
  if (cachedDb) {
    return Promise.resolve(cachedDb);
  }
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB 本地恢复存储。'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'journalId' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        if (cachedDb === db) cachedDb = null;
      };
      db.onclose = () => {
        if (cachedDb === db) cachedDb = null;
      };
      cachedDb = db;
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('打开编辑器恢复数据库失败。'));
  });
}

export const indexedDbCrashRecoveryStore: CrashRecoveryStore = {
  async get(journalId) {
    try {
      const db = await openRecoveryDb();
      return await new Promise<JournalCrashSnapshot | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(journalId);
        req.onsuccess = () => {
          const row = req.result as JournalCrashSnapshot | undefined;
          if (row && row.journalId === journalId && row.form && Array.isArray(row.blocks)) {
            resolve(row);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => reject(req.error ?? new Error('读取本地恢复快照失败'));
      });
    } catch {
      // 隐私模式或 IndexedDB 不可用时降级返回 null，绝不阻塞正常编辑
      return null;
    }
  },

  async put(snapshot) {
    const db = await openRecoveryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('保存本地恢复快照失败'));
      tx.onabort = () => reject(tx.error ?? new Error('保存本地恢复快照被中止'));
    });
  },

  putImmediate(snapshot) {
    if (!cachedDb) {
      void this.put(snapshot).catch(() => {});
      return;
    }
    try {
      // 同步在当前事件栈发起事务，确保 pagehide / beforeunload 刷新窗口内也能提交落盘
      const tx = cachedDb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot);
    } catch {
      // 连接意外失效时回退异步重连
      cachedDb = null;
      void this.put(snapshot).catch(() => {});
    }
  },

  async remove(journalId) {
    try {
      const db = await openRecoveryDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(journalId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('清理本地恢复快照失败'));
        tx.onabort = () => reject(tx.error ?? new Error('清理本地恢复快照被中止'));
      });
    } catch {
      // 清理失败不应打断已完成云端保存的结果提示
    }
  },
};
