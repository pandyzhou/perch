import { toast } from '../store/panel';

/**
 * Copy text, with a toast; without clipboard permission it falls back to a hidden field (every page uses it).
 * The old copyText() of static/app.js. Resolves to whether it worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      toast('已复制', 'success');
      return true;
    }
  } catch { /* the fallback below */ }
  let ok = false;
  if (typeof document !== 'undefined') {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    try {
      ta.select();
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
  }
  toast(ok ? '已复制' : '复制失败，请手动选中复制', ok ? 'success' : 'error');
  return ok;
}
