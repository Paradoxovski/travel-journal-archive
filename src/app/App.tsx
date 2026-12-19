import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorNotice } from '../components/ErrorNotice';
import { MapPage } from '../pages/MapPage';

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

/** 应用根组件：Task 0.1 阶段直接挂载公开 MapPage */
export function App() {
  return (
    <AppErrorBoundary>
      <MapPage />
    </AppErrorBoundary>
  );
}
