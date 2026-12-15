import { AccountsCard } from './AccountsCard';
import { HeldCard } from './HeldCard';
import { MonitorCard } from './MonitorCard';

/**
 * The 状态 tab: the accounts with their balances, the machines they hold, and 机器监控. The 历史趋势 dialog (trend.ts) is a placeholder
 * until its batch moves over.
 */
export function DashboardPage() {
  return (
    <>
      <AccountsCard />
      <HeldCard />
      <MonitorCard />
    </>
  );
}
