export interface AuthorSuggestionSource {
  author_name: string | null;
  author_nickname: string | null;
}

export interface AuthorSuggestion {
  name: string;
  nickname: string;
}

/** 统一去除首尾空白并把连续空白折叠为单个空格，避免同一作者被反复推荐。 */
function normalizeAuthorText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * 从现有手记归纳作者建议。
 * - 输入顺序沿用后台列表的旅行日期倒序，最近使用过的作者先出现。
 * - 同一姓名只保留一项；优先保留最近一条记录里的昵称，最近为空时才回看更早的昵称。
 * - 没有姓名的记录无法用于姓名补全；仅昵称不生成姓名建议。
 */
export function buildAuthorSuggestions(
  sources: readonly AuthorSuggestionSource[]
): AuthorSuggestion[] {
  const byName = new Map<string, AuthorSuggestion>();
  for (const source of sources) {
    const name = normalizeAuthorText(source.author_name);
    if (!name) {
      continue;
    }
    const nickname = normalizeAuthorText(source.author_nickname);
    const key = name.toLocaleLowerCase('zh-Hans-CN');
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, { name, nickname });
    } else if (!existing.nickname && nickname) {
      existing.nickname = nickname;
    }
  }
  return Array.from(byName.values());
}

/** 按姓名或昵称包含关系即时筛选；空输入时展示最近的作者。 */
export function filterAuthorSuggestions(
  suggestions: readonly AuthorSuggestion[],
  query: string,
  limit = 6
): AuthorSuggestion[] {
  const normalizedQuery = normalizeAuthorText(query).toLocaleLowerCase('zh-Hans-CN');
  const matched = normalizedQuery
    ? suggestions.filter(
        (suggestion) =>
          suggestion.name.toLocaleLowerCase('zh-Hans-CN').includes(normalizedQuery) ||
          suggestion.nickname
            .toLocaleLowerCase('zh-Hans-CN')
            .includes(normalizedQuery)
      )
    : suggestions;
  return matched.slice(0, Math.max(0, limit));
}
