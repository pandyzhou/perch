import type { Account } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { cx } from '../../lib/cx';
import { intervalOptions, usageMeta } from '../../lib/held';
import { phaseText } from '../../lib/phase';
import { grabFailed, grabText, usageFailed, usageLine } from '../../lib/usage';
import { useNow } from '../../lib/useNow';
import { addAccount, manageAccount } from '../../store/accounts';
import { usePanel } from '../../store/panel';
import { refreshUsage, setUsageInterval } from '../../store/usage';
import { Button, Card, CardHead, Dropdown, InlineSelect, Note, PhaseBadge, Row } from '../../ui';

const LINE = 'mt-2 mb-0 text-[12px] [word-break:break-all]';

/**
 * One account's block: its name and state, its compute units, where its grab is (the countdown moves), and 登录与凭证.
 * Grabs start and stop on the 抢机 tab, so there is no button for them here.
 */
function AcctItem({ account, now }: { account: Account; now: number }) {
  const status = usePanel((s) => s.statuses[account.id]);
  const usage = usePanel((s) => s.usage[account.id]);
  const known = usePanel((s) => s.statusLoaded);
  const usageLoaded = usePanel((s) => s.usageLoaded);
  const interval = usePanel((s) => s.usageInterval);
  const line = grabText(status, now);
  return (
    <div
      role="group"
      aria-label={account.name}
      data-part="acct-item"
      data-id={account.id}
      className="p-[12px_14px] border-3 border-ink bg-paper shadow-[4px_4px_0_var(--shadow-ink)]"
    >
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <span data-part="acct-name" className="text-[18px] font-black leading-[1.3] [word-break:break-all]">{account.name}</span>
        <PhaseBadge phase={status?.phase} compact data-part="acct-phase">{known ? phaseText(status) : '加载中…'}</PhaseBadge>
      </div>
      <p data-part="acct-cu" className={cx(LINE, usageFailed(usage) ? 'text-error-text' : 'text-muted')}>{usageLine(usage, usageLoaded, interval)}</p>
      <p data-part="acct-grab" hidden={!line} className={cx(LINE, grabFailed(status) && 'text-error-text')}>{line}</p>
      <div data-part="acct-buttons" className="acct-buttons flex flex-wrap items-center gap-2.5 mt-2.5">
        <Button small ghost onClick={() => { manageAccount(account.id); }}>登录与凭证</Button>
      </div>
    </div>
  );
}

/** 「账号」: every account with what it does and its balance; the interval of the automatic balance query, 刷新余额, + 添加账号. */
export function AccountsCard() {
  const accounts = usePanel((s) => s.accounts);
  const usage = usePanel((s) => s.usage);
  const interval = usePanel((s) => s.usageInterval);
  const loaded = usePanel((s) => s.usageLoaded);
  const now = useNow();
  const refresh = useBusy();
  const add = useBusy();
  return (
    <Card className="acct-card">
      <CardHead title="账号">
        <Row>
          <InlineSelect text="余额自动刷新" width="w-[136px]">
            <Dropdown
              id="usage-interval"
              options={intervalOptions(interval)}
              value={loaded ? String(interval) : '0'}
              onChange={(v) => { void setUsageInterval(Number(v)); }}
            />
          </InlineSelect>
          <Button small id="btn-usage-refresh" disabled={refresh.busy} onClick={() => { void refresh.run(refreshUsage); }}>刷新余额</Button>
          <Button small ghost id="btn-add-account-ov" disabled={add.busy} onClick={() => { void add.run(addAccount); }}>+ 添加账号</Button>
        </Row>
      </CardHead>
      <div id="acct-list" className="grid gap-3.5">
        {(accounts ?? []).map((a) => <AcctItem key={a.id} account={a} now={now} />)}
      </div>
      <Note id="u-meta" small bare className="usage-meta mt-3.5 mb-0">{usageMeta(usage, interval, loaded)}</Note>
      <Note small>开始和停止抢机在「抢机」页。所有账号共用那里的候选机型和重试设置；每个账号各自抢机，消耗自己的计算单元。</Note>
    </Card>
  );
}
