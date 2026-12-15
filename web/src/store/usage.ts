// What the 状态 page's 账号 card does with the balances (static/app.js: the change of #usage-interval, #btn-usage-refresh).
// The balances themselves come with the first requests (store/session.ts) and the `usage` event (store/events.ts).
import { api } from '../api/client';
import type { AccountUsage } from '../api/types';
import { intervalSaved } from '../lib/held';
import { errorText } from '../lib/errors';
import { accApi } from './accounts';
import { toast, usePanel } from './panel';
import { loadUsage } from './session';

/** 「余额自动刷新」: save the interval (0 = off); a failure is told and the page asks what the panel holds. */
export async function setUsageInterval(mins: number): Promise<void> {
  try {
    const r = await api<{ interval_mins: number }>('PUT', '/api/usage/settings', { interval_mins: mins });
    usePanel.setState({ usageInterval: r.interval_mins });
    toast(intervalSaved(mins), 'success');
  } catch (e) {
    toast(errorText(e), 'error');
    loadUsage().catch(() => undefined);
  }
}

/** 「刷新余额」: query every account at once; one that fails keeps its last result. */
export async function refreshUsage(): Promise<void> {
  const accounts = usePanel.getState().accounts ?? [];
  await Promise.all(accounts.map(async (a) => {
    try {
      const r = await api<{ usage: AccountUsage }>('POST', accApi(a.id, '/usage/refresh'));
      usePanel.setState((s) => ({ usage: { ...s.usage, [a.id]: r.usage } }));
    } catch { /* its block shows the last result */ }
  }));
}
