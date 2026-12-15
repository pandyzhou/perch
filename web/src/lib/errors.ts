/** The words of a caught error: its message (the panel's own text for a refused request), else the value as text. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
