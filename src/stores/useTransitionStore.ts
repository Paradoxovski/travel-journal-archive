import { create } from 'zustand';

export interface JournalExpandSourceRect {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: number;
}

export interface JournalExpandTransitionPayload {
  slug: string;
  title: string;
  subtitle?: string | null;
  sourceRect: JournalExpandSourceRect;
}

interface TransitionStoreState {
  active: JournalExpandTransitionPayload | null;
  phase: 'idle' | 'expanding' | 'fading';
  startJournalExpand: (payload: JournalExpandTransitionPayload) => boolean;
  markFading: () => void;
  clearTransition: () => void;
}

/**
 * 全局手记全屏扩张转场状态（带防重入锁）
 * 捕获右侧信息窗当前位置（正常态、放大态或移动端 Bottom Sheet），平滑扩至全视口后衔接阅读页
 */
export const useTransitionStore = create<TransitionStoreState>((set, get) => ({
  active: null,
  phase: 'idle',

  startJournalExpand(payload) {
    if (get().phase !== 'idle') {
      return false;
    }
    set({ active: payload, phase: 'expanding' });
    return true;
  },

  markFading() {
    if (get().phase === 'expanding') {
      set({ phase: 'fading' });
    }
  },

  clearTransition() {
    set({ active: null, phase: 'idle' });
  },
}));
