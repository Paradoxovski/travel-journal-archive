import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../db/database.types';

export type TypedSupabaseClient = SupabaseClient<Database>;

const DEFAULT_MEDIA_BUCKET = 'journal-media';

/** 读取公开 Supabase 环境变量（仅使用 publishable key，严禁引入 secret/service_role key） */
export function getSupabaseEnv(): {
  url: string;
  publishableKey: string;
  mediaBucket: string;
} {
  const url = (import.meta.env?.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const publishableKey = (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
  const mediaBucket =
    (import.meta.env?.VITE_MEDIA_BUCKET ?? '').trim() || DEFAULT_MEDIA_BUCKET;

  return { url, publishableKey, mediaBucket };
}

export function isSupabaseConfigured(): boolean {
  const { url, publishableKey } = getSupabaseEnv();
  return Boolean(url && publishableKey);
}

export function getMediaBucketName(): string {
  return getSupabaseEnv().mediaBucket;
}

let cachedClient: TypedSupabaseClient | null = null;
let cachedSignature = '';

/**
 * 获取公开 Supabase 客户端单例
 * 若缺少 VITE_SUPABASE_URL 或 VITE_SUPABASE_PUBLISHABLE_KEY 则抛出明确错误，绝不回退硬编码凭据
 */
export function getSupabaseClient(): TypedSupabaseClient {
  const { url, publishableKey } = getSupabaseEnv();
  if (!url || !publishableKey) {
    throw new Error(
      '缺少 Supabase 公开环境变量：请在 .env.local 或构建环境中配置 VITE_SUPABASE_URL 与 VITE_SUPABASE_PUBLISHABLE_KEY。'
    );
  }

  const signature = `${url}|${publishableKey}`;
  if (!cachedClient || cachedSignature !== signature) {
    cachedClient = createClient<Database>(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    cachedSignature = signature;
  }

  return cachedClient;
}
