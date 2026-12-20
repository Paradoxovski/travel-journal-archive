import { getMediaBucketName, getSupabaseEnv, isSupabaseConfigured } from '../supabase/client';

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

  // 允许站内静态资源、受控 HTTP(S) 外链与轻量内联 SVG 占位图
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/svg+xml')
  ) {
    return trimmed;
  }

  // 拒绝明显不安全的协议前缀或目录穿越路径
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
