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
  remove(journalId: string): Promise<void>;
}

const DB_NAME = 'tja_journal_editor_recovery_db';
const DB_VERSION = 1;
const STORE_NAME = 'editor_drafts';

function openRecoveryDb(): Promise<IDBDatabase> {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('打开编辑器恢复数据库失败。'));
  });
}

export const indexedDbCrashRecoveryStore: CrashRecoveryStore = {
  async get(journalId) {
    try {
      const db = await openRecoveryDb();
      try {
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
      } finally {
        db.close();
      }
    } catch {
      // 隐私模式或 IndexedDB 不可用时降级返回 null，绝不阻塞正常编辑
      return null;
    }
  },

  async put(snapshot) {
    const db = await openRecoveryDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(snapshot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('保存本地恢复快照失败'));
        tx.onabort = () => reject(tx.error ?? new Error('保存本地恢复快照被中止'));
      });
    } finally {
      db.close();
    }
  },

  async remove(journalId) {
    try {
      const db = await openRecoveryDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(journalId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('清理本地恢复快照失败'));
          tx.onabort = () => reject(tx.error ?? new Error('清理本地恢复快照被中止'));
        });
      } finally {
        db.close();
      }
    } catch {
      // 清理失败不应打断已完成云端保存的结果提示
    }
  },
};
