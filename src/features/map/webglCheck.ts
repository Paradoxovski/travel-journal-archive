/**
 * 探测当前浏览器环境是否支持 WebGL（优先 WebGL2，其次 WebGL1）
 * 探测结束后立即显式释放临时上下文，避免占用浏览器 WebGL 上下文配额
 */
export function checkWebGLSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  try {
    const canvas = document.createElement('canvas');
    const context =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false });

    if (!context) {
      return false;
    }

    const loseExt = context.getExtension('WEBGL_lose_context');
    loseExt?.loseContext();
    return true;
  } catch {
    return false;
  }
}
