import { TABS, navigate, useRoute } from '../router';
import { usePanel } from '../store/panel';
import { cx } from '../lib/cx';

/** The eight tabs. The active one is black and tilted; the address (hash) follows the click. */
export function Tabs() {
  const route = useRoute();
  const createSub = usePanel((s) => s.createSub);
  return (
    <nav data-part="tabs" className="tabs flex flex-wrap gap-3.5 max-w-[1200px] mx-auto px-6 pt-[18px] max-[640px]:px-3.5">
      {TABS.map((t) => {
        const on = route.tab === t.id;
        return (
          <button
            key={t.id}
            type="button"
            data-tab={t.id}
            // 创作 goes back to the sub-page shown last
            onClick={() => navigate({ tab: t.id, sub: t.id === 'create' ? createSub : null })}
            className={cx(
              'font-bold text-[14px] leading-[1.2] tracking-[.06em] border-4 border-ink rounded-none cursor-pointer px-[18px] py-2',
              'transition-[background-color,color,box-shadow,translate,rotate] duration-150',
              on
                ? 'active bg-ink text-card -rotate-2 shadow-[4px_4px_0_var(--coral)] hover:text-inverse-accent'
                : 'text-ink bg-card shadow-hard-sm hover:bg-honey hover:text-on-accent hover:shadow-hard active:translate-x-1.5 active:translate-y-1.5 active:shadow-none',
            )}
          >
            {t.label}
          </button>
        );
      })}
    </nav>
  );
}
