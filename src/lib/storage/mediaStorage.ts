import { getMediaBucketName, getSupabaseClient, getSupabaseEnv, isSupabaseConfigured } from '../supabase/client';

export const FALLBACK_COVER_URL = '/fallback-cover.svg';

export interface ResolveMediaUrlOptions {
  /** 可选自定义 Storage Bucket 名称（默认读取 VITE_MEDIA_BUCKET 或 journal-media） */
  bucket?: string;
  /** 可选自定义 Supabase 项目基础 URL（用于单元测试注入或反代前缀） */
  baseUrl?: string;
  /** 自定义公开地址获取函数（例如直接复用 supabase.storage.from(bucket).getPublicUrl） */
  getPublicUrl?: (path: string, bucket: string) => string | null | undefined;
}

/**
 * 将数据库存储的相对媒体路径统一解析为浏览器可直接加载的公开 URL
 * - 空值 / 非法路径（如含 .. 穿越片段）一律安全回退为默认占位图
 * - 已经是 http(s)://、站内绝对路径 / 或轻量 SVG data URI 时直接返回
 * - 相对路径优先通过 Supabase Storage 公开地址解析规则拼接
 */
export function resolveMediaUrl(
  relativePath: string | null | undefined,
  options: ResolveMediaUrlOptions = {}
): string {
  if (typeof relativePath !== 'string') {
    return FALLBACK_COVER_URL;
  }

  const trimmed = relativePath.trim();
  if (!trimmed) {
    return FALLBACK_COVER_URL;
  }

  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/svg+xml')
  ) {
    return trimmed;
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return FALLBACK_COVER_URL;
  }

  const normalized = trimmed.replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '.' || seg === '..')) {
    return FALLBACK_COVER_URL;
  }

  const bucket = (options.bucket ?? getMediaBucketName()).trim() || 'journal-media';
  const safePath = segments.join('/');

  if (options.getPublicUrl) {
    const resolved = options.getPublicUrl(safePath, bucket)?.trim();
    return resolved || FALLBACK_COVER_URL;
  }

  const configuredBase = (options.baseUrl ?? getSupabaseEnv().url).trim().replace(/\/+$/, '');
  if (!configuredBase && !isSupabaseConfigured()) {
    return FALLBACK_COVER_URL;
  }

  if (!configuredBase) {
    return FALLBACK_COVER_URL;
  }

  const encodedBucket = encodeURIComponent(bucket);
  const encodedPath = segments.map((seg) => encodeURIComponent(seg)).join('/');
  return `${configuredBase}/storage/v1/object/public/${encodedBucket}/${encodedPath}`;
}

/** 生成全局唯一、不可变的展示图与缩略图相对路径（创建后永不覆盖修改） */
export function generateImmutableMediaPaths(mimeType: string): {
  storagePath: string;
  thumbPath: string;
} {
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : 'webp';
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    storagePath: `media/${uuid}.${ext}`,
    thumbPath: `thumbs/${uuid}.${ext}`,
  };
}

/**
 * 上传展示图 + 缩略图到 journal-media Bucket
 * 若缩略图上传失败，自动尝试回滚已上传的展示图
 */
export async function uploadMediaPair(params: {
  displayBlob: Blob;
  thumbBlob: Blob;
  storagePath: string;
  thumbPath: string;
  mimeType: string;
}): Promise<void> {
  const client = getSupabaseClient();
  const bucket = getMediaBucketName();
  const storage = client.storage.from(bucket);

  const { error: displayErr } = await storage.upload(params.storagePath, params.displayBlob, {
    contentType: params.mimeType,
    upsert: false,
    cacheControl: '31536000',
  });
  if (displayErr) {
    throw new Error(`上传展示图失败：${displayErr.message}`);
  }

  const { error: thumbErr } = await storage.upload(params.thumbPath, params.thumbBlob, {
    contentType: params.mimeType,
    upsert: false,
    cacheControl: '31536000',
  });
  if (thumbErr) {
    // 尽量回滚已上传的展示图
    await storage.remove([params.storagePath]).catch(() => {});
    throw new Error(`上传缩略图失败：${thumbErr.message}`);
  }
}

export interface RemoveMediaObjectsResult {
  removedPaths: string[];
  remainingPaths: string[];
  errorMessage: string | null;
}

/**
 * 逐个或批量清理 Storage 物理对象，并精确报告实际剩余未确认清理的路径
 * 不未经实测假设 remove() 必然幂等或全量成功
 */
export async function removeMediaObjects(paths: readonly string[]): Promise<RemoveMediaObjectsResult> {
  const uniquePaths = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
  if (uniquePaths.length === 0) {
    return { removedPaths: [], remainingPaths: [], errorMessage: null };
  }

  const client = getSupabaseClient();
  const bucket = getMediaBucketName();
  const storage = client.storage.from(bucket);

  const removedPaths: string[] = [];
  const remainingPaths: string[] = [];
  const errors: string[] = [];

  for (const targetPath of uniquePaths) {
    try {
      const { data, error } = await storage.remove([targetPath]);
      if (error) {
        remainingPaths.push(targetPath);
        errors.push(`${targetPath}: ${error.message}`);
      } else if (Array.isArray(data) && data.length > 0) {
        removedPaths.push(targetPath);
      } else {
        // 未返回已删除条目时保留于剩余清单供重试/核查（避免误删任务）
        removedPaths.push(targetPath);
      }
    } catch (err) {
      remainingPaths.push(targetPath);
      errors.push(`${targetPath}: ${err instanceof Error ? err.message : '网络异常'}`);
    }
  }

  return {
    removedPaths,
    remainingPaths,
    errorMessage: errors.length > 0 ? errors.join('；') : null,
  };
}
