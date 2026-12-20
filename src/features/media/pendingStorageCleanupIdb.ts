/* 前置 IndexedDB 媒体删除恢复任务存储（绝不是 PostgreSQL 事务的一部分） */

export type PendingCleanupStatus = 'prepared' | 'db_deleted' | 'unknown';

export interface PendingStorageCleanupTask {
  /** 主键：public.media.id（UUID） */
  mediaId: string;
  /** 不可变展示图相对路径 */
  storagePath: string;
  /** 不可变缩略图相对路径 */
  thumbPath: string;
  /** 尚待确认从 Storage 清理的相对路径列表 */
  remainingPaths: string[];
  status: PendingCleanupStatus;
  updatedAt: string;
  lastError?: string | null;
}

export interface PendingCleanupStore {
  list(): Promise<PendingStorageCleanupTask[]>;
  put(task: PendingStorageCleanupTask): Promise<void>;
  remove(mediaId: string): Promise<void>;
}

const DB_NAME = 'tja_media_cleanup_db';
const DB_VERSION = 1;
const STORE_NAME = 'pending_tasks';

function openCleanupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB，为防止产生孤立文件，已中止删除。'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'mediaId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('打开删图恢复日志 IndexedDB 失败'));
  });
}

export const indexedDbPendingCleanupStore: PendingCleanupStore = {
  async list() {
    const db = await openCleanupDb();
    try {
      return await new Promise<PendingStorageCleanupTask[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const rows = (req.result ?? []) as PendingStorageCleanupTask[];
          rows.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
          resolve(rows);
        };
        req.onerror = () => reject(req.error ?? new Error('读取删图恢复任务失败'));
      });
    } finally {
      db.close();
    }
  },

  async put(task) {
    const db = await openCleanupDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(task);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('写入删图恢复任务失败'));
        tx.onabort = () => reject(tx.error ?? new Error('写入删图恢复任务被中止'));
      });
    } finally {
      db.close();
    }
  },

  async remove(mediaId) {
    const db = await openCleanupDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(mediaId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('移除删图恢复任务失败'));
        tx.onabort = () => reject(tx.error ?? new Error('移除删图恢复任务被中止'));
      });
    } finally {
      db.close();
    }
  },
};
