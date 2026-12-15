import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import type { Account, LogEntry } from '../api/types';
import { accountName } from '../store/accounts';
import { cx } from '../lib/cx';

/**
 * One line of the live log: its time, the account it is about (only when there is more than one account to tell
 * apart), the words. A warning and an error have a wash behind them; a success is a mint bar with a frame.
 */
export function LogLine({ entry, accounts }: { entry: LogEntry; accounts: readonly Account[] | null }) {
  return (
    <div
      data-part="log-line"
      data-level={entry.level}
      className={cx(
        'flex gap-3 px-1 py-0.5 whitespace-pre-wrap [word-break:break-word]',
        entry.level === 'warn' && 'bg-warn-wash',
        entry.level === 'error' && 'bg-error-wash',
        entry.level === 'success' && 'bg-mint text-on-accent [--dim:var(--on-accent-dim)] font-extrabold border-2 border-ink my-0.5',
      )}
    >
      <span data-part="log-time" className="shrink-0 text-dim">{new Date(entry.ts).toLocaleTimeString()}</span>
      {entry.account && (accounts?.length ?? 0) > 1 && (
        <span
          data-part="log-account"
          className="shrink-0 self-start max-w-[120px] px-1.5 border-2 border-ink bg-card text-ink text-[11px] leading-[15px] overflow-hidden text-ellipsis whitespace-nowrap"
        >
          {accountName(accounts, entry.account)}
        </span>
      )}
      <span data-part="log-msg">{entry.msg}</span>
    </div>
  );
}

/**
 * The box of log lines, 440 px high, scrolling. With `follow` it keeps at its end: when a line comes, when the
 * accounts change (their names appear on the lines) and when `shownKey` changes (a hidden box does not scroll, so
 * the page that shows it again passes something that changes then). Switching `follow` on does not scroll by itself.
 */
export function LogBox({ lines, accounts, follow, shownKey, className, ...rest }: {
  lines: readonly LogEntry[];
  accounts: readonly Account[] | null;
  follow: boolean;
  shownKey?: unknown;
} & Omit<ComponentProps<'div'>, 'children'>) {
  const box = useRef<HTMLDivElement>(null);
  const followNow = useRef(follow);
  followNow.current = follow;
  useLayoutEffect(() => {
    const el = box.current;
    if (followNow.current && el) el.scrollTop = el.scrollHeight;
  }, [lines, accounts, shownKey]);
  return (
    <div
      ref={box}
      data-part="log-box"
      className={cx('h-[440px] overflow-y-auto bg-paper border-4 border-ink px-3 py-2.5 font-mono text-[12px] font-semibold', className)}
      {...rest}
    >
      {lines.map((e) => <LogLine key={e.id} entry={e} accounts={accounts} />)}
    </div>
  );
}
