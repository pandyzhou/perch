import type { Account } from '../../api/types';
import { candLabel, candidatesFor, defaultAccountId } from '../../lib/candidates';
import { cx } from '../../lib/cx';
import { useBusy } from '../../lib/busy';
import { grabbable, grabbing } from '../../lib/grab';
import { phaseText } from '../../lib/phase';
import { grabFailed, grabText, usageFailed, usageLine } from '../../lib/usage';
import { useNow } from '../../lib/useNow';
import { startGrab, stopGrab } from '../../store/grab';
import { usePanel } from '../../store/panel';
import { Button, PhaseBadge } from '../../ui';

const LINE = 'mt-2 mb-0 text-[12px] [word-break:break-all]';

/** One account's part: its name and state, which rows it grabs with, where its grab is (the countdown moves), its compute units. */
function GrabAcct({ account, defaultId }: { account: Account; defaultId: string }) {
  const status = usePanel((s) => s.statuses[account.id]);
  const usage = usePanel((s) => s.usage[account.id]);
  const config = usePanel((s) => s.config);
  const known = usePanel((s) => s.statusLoaded);
  const usageLoaded = usePanel((s) => s.usageLoaded);
  const interval = usePanel((s) => s.usageInterval);
  const now = useNow();
  const rows = candidatesFor(config, account.id, defaultId);
  const line = grabText(status, now);
  return (
    <div
      data-part="grab-acct"
      data-id={account.id}
      className="p-[12px_14px] border-3 border-ink bg-paper shadow-[4px_4px_0_var(--shadow-ink)]"
    >
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <span data-part="acct-name" className="text-[18px] font-black leading-[1.3] [word-break:break-all]">{account.name}</span>
        <PhaseBadge phase={status?.phase} compact data-part="acct-phase">{known ? phaseText(status) : '加载中…'}</PhaseBadge>
      </div>
      <p data-part="grab-plan" data-none={rows.length ? undefined : 'true'} className={cx(LINE, 'font-bold', !rows.length && 'text-muted')}>
        {rows.length ? `会抢：${rows.map(candLabel).join(' → ')}` : '没有分到机型，「开始抢机」不会让它抢'}
      </p>
      <p data-part="grab-line" hidden={!line} className={cx(LINE, grabFailed(status) && 'text-error-text')}>{line}</p>
      <p data-part="grab-cu" className={cx(LINE, usageFailed(usage) ? 'text-error-text' : 'text-muted')}>{usageLine(usage, usageLoaded, interval)}</p>
    </div>
  );
}

/** 开始抢机 / 停止抢机 for every account, and under them each account's part. */
export function GrabAccounts() {
  const accounts = usePanel((s) => s.accounts);
  const config = usePanel((s) => s.config);
  const statuses = usePanel((s) => s.statuses);
  const known = usePanel((s) => s.statusLoaded);
  const start = useBusy();
  const stop = useBusy();
  const defaultId = defaultAccountId(accounts);
  const canStart = known && grabbable(accounts, config, statuses, defaultId).length > 0;
  const canStop = grabbing(accounts, statuses).length > 0;
  return (
    <>
      <div
        data-part="grab-run"
        data-no-save=""
        className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 mt-[18px] pt-4 border-t-[3px] border-dashed border-ink"
      >
        <Button id="btn-grab-start" variant="primary" small disabled={!canStart || start.busy} onClick={() => { void start.run(startGrab); }}>开始抢机</Button>
        <Button id="btn-grab-stop" small disabled={!canStop || stop.busy} onClick={() => { void stop.run(stopGrab); }}>停止抢机</Button>
      </div>
      <div id="grab-accounts" className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3.5 mt-3.5">
        {(accounts ?? []).map((a) => <GrabAcct key={a.id} account={a} defaultId={defaultId} />)}
      </div>
    </>
  );
}
