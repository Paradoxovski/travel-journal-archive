import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from './client';

/**
 * 管理员身份探测（唯一允许的前端探测入口）
 * 严格调用公开包装函数 public.is_current_user_admin()，绝不直接调用 private.is_admin()
 */
export async function checkIsCurrentUserAdmin(): Promise<boolean> {
  if (!isSupabaseConfigured()) {
    return false;
  }
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('is_current_user_admin');
  if (error) {
    console.warn('调用 is_current_user_admin 失败:', error.message);
    return false;
  }
  return data === true;
}

export async function getCurrentSession(): Promise<Session | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }
  const client = getSupabaseClient();
  const { data, error } = await client.auth.getSession();
  if (error) {
    console.warn('读取当前 Auth 会话失败:', error.message);
    return null;
  }
  return data.session ?? null;
}

export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<{ session: Session | null; isAdmin: boolean }> {
  const client = getSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    throw error;
  }
  const session = data.session ?? null;
  if (!session) {
    return { session: null, isAdmin: false };
  }
  const isAdmin = await checkIsCurrentUserAdmin();
  return { session, isAdmin };
}

/** 从 Supabase Auth 用户元数据派生公开显示名；未设置时回退邮箱前缀。 */
export function getDisplayNameFromSession(
  session: Session | null | undefined
): string | null {
  if (!session?.user) return null;
  const metadata = session.user.user_metadata as Record<string, unknown> | undefined;
  const raw = metadata?.display_name ?? metadata?.name;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim().slice(0, 40);
  }
  const email = session.user.email?.trim();
  return email ? email.split('@')[0] ?? null : null;
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  displayName: string
): Promise<{
  session: Session | null;
  isAdmin: boolean;
  needsEmailConfirmation: boolean;
}> {
  const cleanName = displayName.trim().slice(0, 40);
  if (!cleanName) throw new Error('请输入你的显示名称。');
  if (password.length < 6) throw new Error('密码至少需要 6 位。');
  const client = getSupabaseClient();
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: { data: { display_name: cleanName } },
  });
  if (error) throw error;
  if (!data.session) {
    return { session: null, isAdmin: false, needsEmailConfirmation: true };
  }
  const isAdmin = await checkIsCurrentUserAdmin();
  return { session: data.session, isAdmin, needsEmailConfirmation: false };
}

export async function signOutAuth(): Promise<void> {
  if (!isSupabaseConfigured()) {
    return;
  }
  const client = getSupabaseClient();
  const { error } = await client.auth.signOut();
  if (error) {
    throw error;
  }
}

export function subscribeAuthStateChange(
  callback: (event: AuthChangeEvent, session: Session | null) => void
): () => void {
  if (!isSupabaseConfigured()) {
    return () => {};
  }
  const client = getSupabaseClient();
  const { data } = client.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
  return () => {
    data.subscription.unsubscribe();
  };
}
