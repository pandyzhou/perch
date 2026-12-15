// What ComfyUI (or the panel's proxy) said about a failure, as one line of text: `comfyError` and `errText` of static/runners.js.
import { isObj } from '../http/files';

/** A refusal of ComfyUI, or of the panel's proxy (its 503 JSON says why), as one line (the old `comfyError`). */
export function comfyError(data: unknown, status: number): string {
  if (!isObj(data)) return `ComfyUI 返回 HTTP ${status}`;
  if (typeof data['error'] === 'string') return data['error'];
  const parts: string[] = [];
  const e = data['error'];
  if (isObj(e) && e['message']) parts.push(String(e['message']));
  Object.values(isObj(data['node_errors']) ? data['node_errors'] : {}).forEach((ne) => {
    const n = ne as { errors?: unknown; class_type?: unknown } | null | undefined;
    const errors = (n && n.errors) || [];
    (errors as { details?: unknown; message?: unknown }[]).forEach((x) => parts.push(`${String(n && n.class_type)}：${String(x.details || x.message)}`));
  });
  return parts.join('；') || `ComfyUI 返回 HTTP ${status}`;
}

/** The text of an execution_error (the old `errText`): the node type and the exception message, '' for anything else. */
export const errText = (d: unknown): string => (isObj(d) ? [d['node_type'], d['exception_message']].filter(Boolean).join('：') : '');
