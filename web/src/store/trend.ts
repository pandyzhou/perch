// What the 历史趋势 dialog keeps outside itself: whether it is open (and for which account and machine), and the two things the old page
// kept for the whole visit, not for one opening: the range and the curves that were switched off. <TrendHost/> (pages/dashboard) draws it.
import { create } from 'zustand';
import type { TrendRange } from '../api/types';
import { TREND_DEFAULT_RANGE, type TrendKey } from '../lib/trend';
import { usePanel } from './panel';

export interface TrendTarget {
  /** Counts the openings: a dialog opened again is a new one. */
  id: number;
  account: string;
  /** The machine the dialog starts on (null: the one the panel picks, the last to report). */
  session: string | null;
}

interface TrendState {
  target: TrendTarget | null;
  range: TrendRange;
  hidden: TrendKey[];
}

export const useTrend = create<TrendState>()(() => ({ target: null, range: TREND_DEFAULT_RANGE, hidden: [] }));

let seq = 0;

/** Open the dialog for an account's machine (one that is open stays as it is). */
export function showTrend(account: string, session: string | null): void {
  if (useTrend.getState().target) return;
  seq += 1;
  useTrend.setState({ target: { id: seq, account, session } });
}

export function closeTrend(): void {
  useTrend.setState({ target: null });
}

export function setTrendRange(range: TrendRange): void {
  useTrend.setState({ range });
}

/** Show or hide a curve (the legend's buttons). */
export function toggleTrendKey(key: TrendKey): void {
  useTrend.setState((s) => ({ hidden: s.hidden.includes(key) ? s.hidden.filter((k) => k !== key) : [...s.hidden, key] }));
}

// the login runs out or is left: the dialog goes (a new login starts with none)
usePanel.subscribe((s) => {
  if (s.auth !== 'app' && useTrend.getState().target) closeTrend();
});
