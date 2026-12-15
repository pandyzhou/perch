import { cx } from '../lib/cx';
import { usePanel } from '../store/panel';

/**
 * A short note in the lower right corner (store `toast()`); it never takes a click. Over the enlarged view's panel it goes up by the row of
 * buttons there (`--toast-up`, which the view sets on the root).
 */
export function Toast() {
  const t = usePanel((s) => s.toast);
  return (
    <div
      id="toast"
      key={t?.id}
      className={cx(
        'toast fixed right-6 bottom-[calc(24px+var(--toast-up,0px))] z-[300] max-w-[420px] pointer-events-none px-[18px] py-3 border-4 border-ink shadow-hard animate-mem-in',
        !t && 'hidden',
        t?.type === 'error' ? 'error bg-coral text-on-strong' : t?.type === 'success' ? 'success bg-mint text-on-accent' : 'bg-honey text-on-accent',
      )}
    >
      {t?.msg ?? ''}
    </div>
  );
}
