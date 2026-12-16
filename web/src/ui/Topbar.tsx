import iconUrl from '../assets/logo/perch-icon.svg';
import iconDarkUrl from '../assets/logo/perch-icon-dark.svg';
import { cliVersionText } from '../lib/format';
import { cx } from '../lib/cx';
import { logout } from '../store/session';
import { usePanel } from '../store/panel';
import { Button } from './Button';
import { ThemeToggle } from './ThemeToggle';

/** The autosave note: 有改动… / 保存中… / 已保存 / 未保存：…, nothing when there is none. */
function SaveState() {
  const s = usePanel((st) => st.saveState);
  return (
    <span
      id="save-state"
      aria-live="polite"
      title={s?.kind === 'error' ? s.text : ''}
      className={cx(
        'save-state text-[12px] tracking-[.04em] max-w-[280px] overflow-hidden text-ellipsis whitespace-nowrap empty:hidden',
        s && 'px-2.5 py-1 border-3',
        s?.kind === 'pending' && 'pending border-dashed border-ink bg-card',
        s?.kind === 'ok' && "ok border-solid border-ink bg-mint text-on-accent before:content-['✓_']",
        s?.kind === 'error' && 'error border-solid border-ink bg-coral text-on-strong',
      )}
    >
      {s?.text ?? ''}
    </span>
  );
}

/** The top bar: the logo and the Colab CLI's version, the autosave note, the theme switch and 退出登录. */
export function Topbar() {
  const cli = usePanel((s) => s.meta?.cli_version);
  return (
    <header
      data-part="topbar"
      className="topbar relative z-20 flex items-center justify-between gap-3 flex-wrap px-6 py-3.5 bg-topbar border-b-4 border-ink max-[640px]:px-3.5"
    >
      <div className="brand inline-flex items-center gap-2.5 text-[26px] font-black leading-none tracking-[-0.02em] max-[640px]:text-[20px]">
        <img src={iconUrl} width={40} height={40} alt="Perch" draggable={false} className="logo-light w-10 h-10 shrink-0 max-[640px]:w-8 max-[640px]:h-8" />
        <img src={iconDarkUrl} width={40} height={40} alt="Perch" draggable={false} className="logo-dark w-10 h-10 shrink-0 max-[640px]:w-8 max-[640px]:h-8" />
        <span className="logo inline-block px-2.5 py-1 bg-logo-bg text-logo-ink -rotate-3">Perch</span>{' '}
        <span id="cli-version" className="muted small text-[12px] tracking-[.06em] text-ink font-bold">{cliVersionText(cli)}</span>
      </div>
      <div className="top-actions flex items-center gap-3 flex-wrap">
        <SaveState />
        <ThemeToggle />
        <Button id="btn-logout" ghost onClick={() => { void logout(); }}>退出登录</Button>
      </div>
    </header>
  );
}
