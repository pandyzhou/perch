import { monMachines, selectedMachine } from '../../lib/monitor';
import { trendAccount } from '../../lib/trend';
import { usePanel } from '../../store/panel';
import { showTrend } from '../../store/trend';

/**
 * 历史趋势: open the dialog of the long-range chart (the old `openTrend`). The history is kept per account: that of the machine the 机器监控
 * card shows, else the default account's. <TrendHost/> (in the card) draws the dialog.
 */
export function openTrend(): void {
  const s = usePanel.getState();
  const shown = selectedMachine(monMachines(s.accounts, s.probe, s.statuses), s.monSel);
  // no account at all: the request then goes to the id "undefined", as the old page's did (and fails the same way)
  showTrend(trendAccount(shown, s.accounts) ?? 'undefined', shown ? shown.session : null);
}
