import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { ErrorNotice } from '../components/ErrorNotice';
import { scheduleGlobalMapPrewarm } from '../features/map/globalMapPrewarm';
import { useAuthStore } from '../stores/useAuthStore';
import { AppRouter } from './router';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/** 顶层错误边界：防止未捕获渲染异常导致整个页面黑屏 */
class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || '未知界面异常',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('应用顶层捕获异常:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorNotice
          badge="界面异常"
          title="页面渲染发生意外中断"
          description="当前页面出现未捕获错误，请刷新重试。"
          detail={this.state.message}
          actionLabel="刷新页面"
          onAction={() => window.location.reload()}
        />
      );
    }

    return this.props.children;
  }
}

/** 应用根组件：挂载时初始化 Supabase Auth 会话派生监听 */
export function App() {
  useEffect(() => {
    return useAuthStore.getState().initAuth();
  }, []);

  useEffect(() => {
    // 等当前页面 load 后利用空闲时间走既有 P0–P5 调度器预热共享 Worker；幂等且失败不影响页面。
    scheduleGlobalMapPrewarm();
  }, []);

  return (
    <AppErrorBoundary>
      <AppRouter />
    </AppErrorBoundary>
  );
}
