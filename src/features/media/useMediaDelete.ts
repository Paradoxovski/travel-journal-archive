import { useCallback, useEffect, useState } from 'react';
import type { DeleteMediaCheckedResult, MediaRow } from '../../lib/db/database.types';
import {
  removeMediaObjects,
  type RemoveMediaObjectsResult,
} from '../../lib/storage/mediaStorage';
import { callAdminDeleteMediaChecked } from '../../lib/supabase/adminApi';
import { extractErrorCode, formatDbError } from '../../utils/errorFormat';
import {
  indexedDbPendingCleanupStore,
  type PendingCleanupStore,
  type PendingStorageCleanupTask,
} from './pendingStorageCleanupIdb';

export interface MediaDeleteDeps {
  store: PendingCleanupStore;
  deleteMediaRpc: (mediaId: string) => Promise<DeleteMediaCheckedResult[]>;
  removeStorageObjects: (paths: readonly string[]) => Promise<RemoveMediaObjectsResult>;
  nowIso?: () => string;
}

export type MediaDeleteOutcomeStatus =
  | 'completed'
  | 'refused_in_use'
  | 'aborted_idb_error'
  | 'unknown_pending'
  | 'db_deleted_storage_pending'
  | 'failed_preserved';

export interface MediaDeleteOutcome {
  status: MediaDeleteOutcomeStatus;
  message: string;
}

function isUnknownNetworkOrTimeoutError(error: unknown): boolean {
  const code = extractErrorCode(error);
  if (code) {
    return false;
  }
  const msg =
    error instanceof Error
      ? error.message.toLowerCase()
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message: unknown }).message).toLowerCase()
        : '';
  return (
    msg.includes('fetch') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('abort') ||
    msg.includes('connection')
  );
}

const defaultDeps: MediaDeleteDeps = {
  store: indexedDbPendingCleanupStore,
  deleteMediaRpc: callAdminDeleteMediaChecked,
  removeStorageObjects: removeMediaObjects,
  nowIso: () => new Date().toISOString(),
};

/**
 * 执行单张媒体的受控安全删除（前置 IndexedDB prepared → DB RPC → db_deleted → Storage 清理）
 * 可独立供单元测试注入故障桩验证全部 8 种崩溃恢复场景
 */
export async function executeSafeMediaDelete(
  target: { mediaId: string; storagePath: string; thumbPath: string },
  deps: MediaDeleteDeps = defaultDeps
): Promise<MediaDeleteOutcome> {
  const now = deps.nowIso ?? (() => new Date().toISOString());

  // 步骤 1–3：在调用 DB RPC 之前先将 prepared 写入 IndexedDB（失败立即终止，绝不调用 RPC）
  const preparedTask: PendingStorageCleanupTask = {
    mediaId: target.mediaId,
    storagePath: target.storagePath,
    thumbPath: target.thumbPath,
    remainingPaths: [target.storagePath, target.thumbPath],
    status: 'prepared',
    updatedAt: now(),
    lastError: null,
  };

  try {
    await deps.store.put(preparedTask);
  } catch (err) {
    return {
      status: 'aborted_idb_error',
      message: `写入本地删图恢复日志失败，已中止删除且未触碰数据库或 Storage：${
        err instanceof Error ? err.message : 'IndexedDB 不可用'
      }`,
    };
  }

  // 步骤 4：调用双层受控删图 RPC
  return runRpcAndCleanup(preparedTask, deps);
}

/**
 * 恢复单条 IndexedDB 待清理任务
 * 关键规则：
 * - db_deleted：直接执行/重试 Storage remove()
 * - prepared / unknown：严禁仅凭普通 SELECT 判断，必须重新调用同一 admin_delete_media_checked(p_media_id)
 *   借助内层 FOR UPDATE 与原事务串行化后再按 1 行 / 0 行 / 23503 / 42501 / 超时 确定性决策
 */
export async function recoverSafeMediaDeleteTask(
  task: PendingStorageCleanupTask,
  deps: MediaDeleteDeps = defaultDeps
): Promise<MediaDeleteOutcome> {
  if (task.status === 'db_deleted') {
    return cleanupStorageAndFinalize(task, deps);
  }
  return runRpcAndCleanup(task, deps);
}

async function runRpcAndCleanup(
  task: PendingStorageCleanupTask,
  deps: MediaDeleteDeps
): Promise<MediaDeleteOutcome> {
  const now = deps.nowIso ?? (() => new Date().toISOString());

  let rows: DeleteMediaCheckedResult[];
  try {
    rows = await deps.deleteMediaRpc(task.mediaId);
  } catch (err) {
    const code = extractErrorCode(err);

    // 明确引用拒绝（23503）：删除任务，绝不触碰 Storage
    if (code === '23503') {
      await deps.store.remove(task.mediaId).catch(() => {});
      return {
        status: 'refused_in_use',
        message: '该图片仍被封面、手记正文或闪回配置引用，数据库已拒绝删除，原图完好无损。',
      };
    }

    // 权限错误（42501）或其他明确数据库错误：保留任务，不清理 Storage
    if (code || !isUnknownNetworkOrTimeoutError(err)) {
      const msg = formatDbError(err, '数据库删图 RPC 执行失败');
      await deps.store
        .put({ ...task, updatedAt: now(), lastError: msg })
        .catch(() => {});
      return {
        status: 'failed_preserved',
        message: `${msg}（恢复任务已保留，未清理 Storage）`,
      };
    }

    // 网络中断/超时导致结果未知：标记为 unknown，严禁盲目删除 Storage
    const msg = err instanceof Error ? err.message : '网络中断或超时，结果未知';
    await deps.store
      .put({ ...task, status: 'unknown', updatedAt: now(), lastError: msg })
      .catch(() => {});
    return {
      status: 'unknown_pending',
      message: `删除请求网络中断或超时（${msg}），已标记为待核实状态（unknown），未触碰 Storage。请在网络恢复后点击「恢复核查」。`,
    };
  }

  // 返回 1 行：用 RPC 返回路径；返回 0 行：经行锁串行化确认记录已不存在，使用 IndexedDB 持久化不可变路径
  const deletedRow = rows[0];
  const pathsToDelete = deletedRow
    ? [deletedRow.storage_path, deletedRow.thumb_path]
    : task.remainingPaths.length > 0
      ? task.remainingPaths
      : [task.storagePath, task.thumbPath];

  const dbDeletedTask: PendingStorageCleanupTask = {
    mediaId: task.mediaId,
    storagePath: deletedRow?.storage_path ?? task.storagePath,
    thumbPath: deletedRow?.thumb_path ?? task.thumbPath,
    remainingPaths: Array.from(new Set(pathsToDelete.filter(Boolean))),
    status: 'db_deleted',
    updatedAt: now(),
    lastError: null,
  };

  // 关键保护：更新 IndexedDB 为 db_deleted 失败时，绝不继续调用 Storage 删除
  try {
    await deps.store.put(dbDeletedTask);
  } catch (err) {
    return {
      status: 'aborted_idb_error',
      message: `数据库已确认删除，但更新恢复日志为 db_deleted 失败，已暂停 Storage 清理以防失联：${
        err instanceof Error ? err.message : 'IndexedDB 写入失败'
      }`,
    };
  }

  return cleanupStorageAndFinalize(dbDeletedTask, deps);
}

async function cleanupStorageAndFinalize(
  task: PendingStorageCleanupTask,
  deps: MediaDeleteDeps
): Promise<MediaDeleteOutcome> {
  const now = deps.nowIso ?? (() => new Date().toISOString());
  const targets =
    task.remainingPaths.length > 0 ? task.remainingPaths : [task.storagePath, task.thumbPath];

  const removeResult = await deps.removeStorageObjects(targets);

  if (removeResult.remainingPaths.length === 0) {
    await deps.store.remove(task.mediaId);
    return {
      status: 'completed',
      message: '已安全删除数据库记录并确认清理全部 Storage 图片文件。',
    };
  }

  // 仅保留实际剩余未确认清理的路径，待下次重试
  await deps.store.put({
    ...task,
    status: 'db_deleted',
    remainingPaths: removeResult.remainingPaths,
    updatedAt: now(),
    lastError: removeResult.errorMessage ?? '部分文件清理失败',
  });
  return {
    status: 'db_deleted_storage_pending',
    message: `数据库记录已删除，但以下 Storage 文件尚未确认清理，已保留于恢复队列：${removeResult.remainingPaths.join(', ')}`,
  };
}

/**
 * 媒体库 React Hook：加载待清理恢复任务并封装安全删除/一键恢复交互
 */
export function useMediaDelete(onChanged?: () => void) {
  const [pendingTasks, setPendingTasks] = useState<PendingStorageCleanupTask[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<MediaDeleteOutcome | null>(null);

  const refreshPendingTasks = useCallback(async () => {
    try {
      const list = await indexedDbPendingCleanupStore.list();
      setPendingTasks(list);
    } catch {
      // 隐私模式等环境下 IndexedDB 不可用时保持空数组，实际删除时仍会安全拦截
      setPendingTasks([]);
    }
  }, []);

  useEffect(() => {
    void refreshPendingTasks();
  }, [refreshPendingTasks]);

  const deleteMedia = useCallback(
    async (media: Pick<MediaRow, 'id' | 'storage_path' | 'thumb_path'>) => {
      setBusyId(media.id);
      try {
        const outcome = await executeSafeMediaDelete({
          mediaId: media.id,
          storagePath: media.storage_path,
          thumbPath: media.thumb_path,
        });
        setLastOutcome(outcome);
        await refreshPendingTasks();
        if (outcome.status === 'completed' || outcome.status === 'db_deleted_storage_pending') {
          onChanged?.();
        }
        return outcome;
      } finally {
        setBusyId(null);
      }
    },
    [onChanged, refreshPendingTasks]
  );

  const recoverTask = useCallback(
    async (task: PendingStorageCleanupTask) => {
      setBusyId(task.mediaId);
      try {
        const outcome = await recoverSafeMediaDeleteTask(task);
        setLastOutcome(outcome);
        await refreshPendingTasks();
        if (outcome.status === 'completed' || outcome.status === 'db_deleted_storage_pending') {
          onChanged?.();
        }
        return outcome;
      } finally {
        setBusyId(null);
      }
    },
    [onChanged, refreshPendingTasks]
  );

  return {
    pendingTasks,
    busyId,
    lastOutcome,
    refreshPendingTasks,
    deleteMedia,
    recoverTask,
    clearOutcome: () => setLastOutcome(null),
  };
}
