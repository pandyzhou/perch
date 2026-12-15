import { Card, CardTitle, Note } from '../../ui';
import { AccountsCard } from './AccountsCard';
import { HeldCard } from './HeldCard';

/**
 * The 状态 tab, first part: the accounts with their balances, and the machines they hold. The third card, 机器监控 (and the
 * 历史趋势 dialog), is a placeholder until its batch moves over.
 */
export function DashboardPage() {
  return (
    <>
      <AccountsCard />
      <HeldCard />
      <Card data-part="monitor-card" className="monitor-card">
        <CardTitle>机器监控</CardTitle>
        <Note>机器监控还没有迁移</Note>
      </Card>
    </>
  );
}
