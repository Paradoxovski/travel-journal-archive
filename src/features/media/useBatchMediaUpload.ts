import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaRow } from '../../lib/db/database.types';
import {
  generateImmutableMediaPaths,
  removeMediaObjects,
  uploadMediaPair,
} from '../../lib/storage/mediaStorage';
import { insertMediaRecord } from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';
import { processImageForUpload } from './imageProcessor';

export type BatchUploadItemStatus =
  | 'queued'
  | 'processing'
  | 'uploading'
  | 'done'
  | 'error';

export interface BatchUploadItem {
  localId: string;
  file: File;
  fileName: string;
  folderId: string | null;
  status: BatchUploadItemStatus;
  error?: string;
  result?: MediaRow;
}

const MAX_CONCURRENCY = 2;

let nextLocalSeq = 1;

/**
 * 媒体库批量上传队列 Hook（2 并发受控）
 * - 完整沿用既有去 EXIF 压缩、UUID 不可变路径、双规格上传与入库失败回滚机制
 * - 支持多选/拖放加入、逐张状态可见、单张失败独立重试
 */
export function useBatchMediaUpload(onAnyUploaded?: (row: MediaRow) => void) {
  const [items, setItems] = useState<BatchUploadItem[]>([]);
  const runningIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const onUploadedRef = useRef(onAnyUploaded);
  onUploadedRef.current = onAnyUploaded;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const updateItem = useCallback(
    (localId: string, patch: Partial<BatchUploadItem>) => {
      if (!mountedRef.current) return;
      setItems((prev) =>
        prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
      );
    },
    []
  );

  const runSingleTask = useCallback(
    async (task: BatchUploadItem) => {
      try {
        updateItem(task.localId, { status: 'processing', error: undefined });
        const processed = await processImageForUpload(task.file);
        const { storagePath, thumbPath } = generateImmutableMediaPaths(
          processed.mimeType
        );

        updateItem(task.localId, { status: 'uploading' });
        await uploadMediaPair({
          displayBlob: processed.displayBlob,
          thumbBlob: processed.thumbBlob,
          storagePath,
          thumbPath,
          mimeType: processed.mimeType,
        });

        try {
          const defaultAlt = task.fileName.replace(/\.[^.]+$/, '').trim() || null;
          const inserted = await insertMediaRecord({
            storage_path: storagePath,
            thumb_path: thumbPath,
            width: processed.width,
            height: processed.height,
            mime_type: processed.mimeType,
            size_bytes: processed.sizeBytes,
            exif_stripped: processed.exifStripped,
            alt_text: defaultAlt,
            folder_id: task.folderId,
          });
          updateItem(task.localId, { status: 'done', result: inserted });
          onUploadedRef.current?.(inserted);
        } catch (dbErr) {
          const rollback = await removeMediaObjects([storagePath, thumbPath]);
          const rollbackNote =
            rollback.remainingPaths.length > 0
              ? `（回滚残留：${rollback.remainingPaths.join(', ')}）`
              : '（已自动回滚 Storage 文件）';
          throw new Error(
            `${formatDbError(dbErr, '写入媒体记录失败')}${rollbackNote}`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '上传失败，请重试。';
        updateItem(task.localId, { status: 'error', error: msg });
      } finally {
        runningIdsRef.current.delete(task.localId);
        // 触发下一轮调度
        if (mountedRef.current) {
          setItems((prev) => [...prev]);
        }
      }
    },
    [updateItem]
  );

  // 调度器：始终保持最多 MAX_CONCURRENCY (2) 个上传任务并发
  useEffect(() => {
    const activeCount = runningIdsRef.current.size;
    if (activeCount >= MAX_CONCURRENCY) {
      return;
    }
    const availableSlots = MAX_CONCURRENCY - activeCount;
    const nextTasks = items
      .filter(
        (item) =>
          item.status === 'queued' && !runningIdsRef.current.has(item.localId)
      )
      .slice(0, availableSlots);

    for (const task of nextTasks) {
      runningIdsRef.current.add(task.localId);
      void runSingleTask(task);
    }
  }, [items, runSingleTask]);

  const enqueueFiles = useCallback(
    (files: FileList | readonly File[], folderId: string | null) => {
      const list = Array.from(files).filter((f) => f && f.size > 0);
      if (list.length === 0) {
        return;
      }
      const created: BatchUploadItem[] = list.map((file) => ({
        localId: `batch-${Date.now()}-${nextLocalSeq++}`,
        file,
        fileName: file.name,
        folderId,
        status: 'queued',
      }));
      setItems((prev) => [...created, ...prev]);
    },
    []
  );

  const retryItem = useCallback((localId: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.localId === localId && item.status === 'error'
          ? { ...item, status: 'queued', error: undefined }
          : item
      )
    );
  }, []);

  const clearCompleted = useCallback(() => {
    setItems((prev) => prev.filter((item) => item.status !== 'done'));
  }, []);

  const totalCount = items.length;
  const doneCount = items.filter((i) => i.status === 'done').length;
  const errorCount = items.filter((i) => i.status === 'error').length;
  const activeCount = items.filter(
    (i) => i.status === 'queued' || i.status === 'processing' || i.status === 'uploading'
  ).length;

  return {
    items,
    totalCount,
    doneCount,
    errorCount,
    activeCount,
    isUploading: activeCount > 0,
    enqueueFiles,
    retryItem,
    clearCompleted,
  };
}
