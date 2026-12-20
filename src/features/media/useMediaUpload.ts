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

export interface MediaUploadState {
  uploading: boolean;
  progressText: string | null;
  error: string | null;
  previewUrl: string | null;
  uploadFile: (file: File, altText?: string) => Promise<MediaRow | null>;
  clearError: () => void;
}

/**
 * 浏览器端上传状态机：
 * 文件初检 + EXIF 朝向/隐私剥离 + 双规格压缩 → Storage 上传展示图与缩略图 → public.media 入库
 * 失败回滚：入库失败时尝试删除已上传的 Storage 物理对象；预览 ObjectURL 统一释放
 */
export function useMediaUpload(onUploaded?: (row: MediaRow) => void): MediaUploadState {
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const activePreviewRef = useRef<string | null>(null);

  const revokePreview = useCallback(() => {
    if (activePreviewRef.current) {
      URL.revokeObjectURL(activePreviewRef.current);
      activePreviewRef.current = null;
    }
    setPreviewUrl(null);
  }, []);

  useEffect(() => {
    return () => {
      revokePreview();
    };
  }, [revokePreview]);

  const uploadFile = useCallback(
    async (file: File, altText?: string): Promise<MediaRow | null> => {
      setError(null);
      setUploading(true);
      revokePreview();

      try {
        const localPreview = URL.createObjectURL(file);
        activePreviewRef.current = localPreview;
        setPreviewUrl(localPreview);

        setProgressText('正在修正朝向、剥离 EXIF 并压缩双规格图片…');
        const processed = await processImageForUpload(file);

        const { storagePath, thumbPath } = generateImmutableMediaPaths(processed.mimeType);

        setProgressText('正在上传展示图与缩略图至 Storage…');
        await uploadMediaPair({
          displayBlob: processed.displayBlob,
          thumbBlob: processed.thumbBlob,
          storagePath,
          thumbPath,
          mimeType: processed.mimeType,
        });

        setProgressText('正在写入媒体元数据表…');
        try {
          const inserted = await insertMediaRecord({
            storage_path: storagePath,
            thumb_path: thumbPath,
            width: processed.width,
            height: processed.height,
            mime_type: processed.mimeType,
            size_bytes: processed.sizeBytes,
            exif_stripped: processed.exifStripped,
            alt_text: altText ?? null,
          });
          setProgressText(null);
          onUploaded?.(inserted);
          return inserted;
        } catch (dbErr) {
          // 入库失败回滚已上传的 Storage 物理对象，避免残留孤立文件
          const rollback = await removeMediaObjects([storagePath, thumbPath]);
          const rollbackNote =
            rollback.remainingPaths.length > 0
              ? `（提示：回滚清理未完全成功，待手动核查路径：${rollback.remainingPaths.join(', ')}）`
              : '（已自动回滚 Storage 上传文件）';
          throw new Error(`${formatDbError(dbErr, '写入媒体记录失败')}${rollbackNote}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '上传图片失败，请重试。';
        setError(msg);
        setProgressText(null);
        return null;
      } finally {
        setUploading(false);
        revokePreview();
      }
    },
    [onUploaded, revokePreview]
  );

  return {
    uploading,
    progressText,
    error,
    previewUrl,
    uploadFile,
    clearError: () => setError(null),
  };
}
