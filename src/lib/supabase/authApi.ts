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
