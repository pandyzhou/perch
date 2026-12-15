import { cx } from '../lib/cx';
import { toggleTheme, useDark } from '../lib/theme';

/** The theme switch: pressed while the dark theme is on. There is one in the login form and one in the top bar. */
export function ThemeToggle({ className }: { className?: string }) {
  const dark = useDark();
  return (
    <button
      type="button"
      title="深色主题"
      aria-pressed={dark}
      onClick={toggleTheme}
      className={cx(
        'theme-toggle inline-flex items-center gap-2 font-bold text-[14px] leading-[1.2] tracking-[.06em] border-4 border-ink rounded-none',
        'px-5 py-2.5 cursor-pointer transition-[background-color,color,box-shadow,translate] duration-150',
        'enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-hard-lg',
        'enabled:active:translate-x-1.5 enabled:active:translate-y-1.5 enabled:active:shadow-none',
        dark ? 'bg-honey text-on-accent shadow-[4px_4px_0_var(--coral)]' : 'bg-paper text-ink shadow-hard-sm',
        className,
      )}
    >
      <i aria-hidden="true" className="cg-theme-dot flex-none w-3.5 h-3.5 rounded-full border-2 border-current" />
      深色
    </button>
  );
}
