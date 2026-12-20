import { create } from 'zustand';
import {
  checkIsCurrentUserAdmin,
  getCurrentSession,
  signOutAuth,
  subscribeAuthStateChange,
} from '../lib/supabase/authApi';
import { isSupabaseConfigured } from '../lib/supabase/client';

export type AuthStatus = 'loading' | 'signed_out' | 'signed_in';

/**
 * 管理员认证派生状态 Store（Supabase Auth Client 为 Session 唯一真源）
 * 严格约束：严禁在此处维护第二份 Session / Access Token 副本
 */
interface AuthDerivedState {
  authStatus: AuthStatus;
  userId: string | null;
  email: string | null;
  isAdmin: boolean;
  error: string | null;
  setDerivedFromSession: (
    userId: string | null,
    email: string | null,
    isAdmin: boolean
  ) => void;
  setError: (error: string | null) => void;
  initAuth: () => () => void;
  signOut: () => Promise<void>;
}

let activeVerifySeq = 0;

export const useAuthStore = create<AuthDerivedState>((set) => ({
  authStatus: 'loading',
  userId: null,
  email: null,
  isAdmin: false,
  error: null,

  setDerivedFromSession: (userId, email, isAdmin) =>
    set({
      authStatus: userId ? 'signed_in' : 'signed_out',
      userId,
      email,
      isAdmin: Boolean(userId && isAdmin),
      error: null,
    }),

  setError: (error) => set({ error }),

  initAuth: () => {
    if (!isSupabaseConfigured()) {
      set({
        authStatus: 'signed_out',
        userId: null,
        email: null,
        isAdmin: false,
        error: '缺少 Supabase 公开环境变量配置',
      });
      return () => {};
    }

    let disposed = false;

    const applySession = (userId: string | null, email: string | null) => {
      const seq = ++activeVerifySeq;
      if (!userId) {
        if (!disposed) {
          set({
            authStatus: 'signed_out',
            userId: null,
            email: null,
            isAdmin: false,
            error: null,
          });
        }
        return;
      }

      // 登录态先置 signed_in + loading 校验管理员身份（防止闪现后台越权入口）
      checkIsCurrentUserAdmin()
        .then((isAdmin) => {
          if (disposed || seq !== activeVerifySeq) {
            return;
          }
          set({
            authStatus: 'signed_in',
            userId,
            email,
            isAdmin,
            error: null,
          });
        })
        .catch(() => {
          if (disposed || seq !== activeVerifySeq) {
            return;
          }
          set({
            authStatus: 'signed_in',
            userId,
            email,
            isAdmin: false,
            error: '管理员权限探测失败',
          });
        });
    };

    getCurrentSession()
      .then((session) => {
        if (!disposed) {
          applySession(session?.user?.id ?? null, session?.user?.email ?? null);
        }
      })
      .catch(() => {
        if (!disposed) {
          set({
            authStatus: 'signed_out',
            userId: null,
            email: null,
            isAdmin: false,
            error: '读取登录状态失败',
          });
        }
      });

    const unsubscribe = subscribeAuthStateChange((_event, session) => {
      if (!disposed) {
        applySession(session?.user?.id ?? null, session?.user?.email ?? null);
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  },

  signOut: async () => {
    ++activeVerifySeq;
    await signOutAuth();
    set({
      authStatus: 'signed_out',
      userId: null,
      email: null,
      isAdmin: false,
      error: null,
    });
  },
}));
