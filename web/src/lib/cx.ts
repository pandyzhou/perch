/** Join class names, leaving out what is false, null or empty: cx('a', cond && 'b', undefined). */
export function cx(...parts: ReadonlyArray<string | false | null | undefined>): string {
  return parts.filter((p): p is string => typeof p === 'string' && p !== '').join(' ');
}
