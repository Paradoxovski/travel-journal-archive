/* URL slug 校验与规范化辅助函数 */

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function normalizeSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

export function isValidSlug(slug: string): boolean {
  const trimmed = slug.trim();
  return trimmed.length >= 1 && trimmed.length <= 120 && SLUG_REGEX.test(trimmed);
}
