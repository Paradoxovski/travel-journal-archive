/* PostgreSQL / PostgREST / Supabase Auth 错误归一化为友好中文提示 */

interface ErrorLike {
  code?: string;
  message?: string;
  status?: number;
}

function asErrorLike(error: unknown): ErrorLike {
  if (typeof error === 'object' && error !== null) {
    const obj = error as Record<string, unknown>;
    return {
      code: typeof obj.code === 'string' ? obj.code : undefined,
      message: typeof obj.message === 'string' ? obj.message : undefined,
      status: typeof obj.status === 'number' ? obj.status : undefined,
    };
  }
  if (typeof error === 'string') {
    return { message: error };
  }
  return {};
}

export function extractErrorCode(error: unknown): string | undefined {
  const info = asErrorLike(error);
  if (info.code) {
    return info.code;
  }
  // 兼容 SupabaseArchiveRepository 或自定义 Error 中携带的 [CODE] 标记
  const msg = info.message ?? '';
  const match = msg.match(/\b(23514|23503|23505|42501|22023|P0002)\b/);
  return match?.[1];
}

export function formatDbError(error: unknown, fallback = '操作失败，请稍后重试。'): string {
  const info = asErrorLike(error);
  const code = extractErrorCode(error);
  const msg = (info.message ?? '').trim();

  switch (code) {
    case '23514': {
      if (/permission_status|publish/i.test(msg)) {
        return '授权状态仍为「待确认（pending）」，必须选择「本人创作」或「已获授权」后才能发布手记（23514）。';
      }
      if (/storage_path|thumb_path|immutable/i.test(msg)) {
        return '媒体文件路径创建后不可修改，请仅更新 alt 说明等元数据（23514）。';
      }
      return `数据未通过数据库约束校验（23514）：${msg || '请检查必填项与取值范围。'}`;
    }
    case '23503': {
      if (/Media .* is still referenced|referenced/i.test(msg)) {
        return '该记录仍被其他封面、手记正文或闪回配置引用，无法删除（23503）。';
      }
      return `关联引用不存在或仍在使用中（23503）：${msg || '请先解除关联。'}`;
    }
    case '23505':
      return '存在重复记录（如 slug、路径或排序序号冲突），请修改后再试（23505）。';
    case '42501':
      return '当前账号缺少管理员权限，操作已被数据库拒绝（42501）。';
    case '22023':
      return `输入参数格式不合法（22023）：${msg || '请检查提交内容。'}`;
    case 'P0002':
      return '目标记录不存在或已被删除（P0002）。';
    default:
      return msg || fallback;
  }
}

export function formatAuthError(error: unknown): string {
  const info = asErrorLike(error);
  const msg = (info.message ?? '').toLowerCase();

  if (msg.includes('invalid login credentials')) {
    return '邮箱或密码不正确，请核对后重试。';
  }
  if (msg.includes('email not confirmed')) {
    return '该邮箱尚未完成验证，请先确认邮箱后再登录。';
  }
  if (msg.includes('too many requests') || msg.includes('rate limit')) {
    return '尝试过于频繁，请稍候再试。';
  }
  if (info.message?.trim()) {
    return info.message.trim();
  }
  return '登录失败，请检查网络或配置后重试。';
}
