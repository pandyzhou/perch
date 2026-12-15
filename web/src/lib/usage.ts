// What the pages say of an account's compute units and of its grab (static/app.js: usageLine, grabText, isGrabbing).
import type { AccountStatus, AccountUsage } from '../api/types';
import { fmtDuration, fmtHours, fmtNear, fmtNum } from './format';

/** Whether the account is grabbing now. */
export const isGrabbing = (s: Partial<AccountStatus> | null | undefined): boolean => !!s && (s.grabbing ?? 0) > 0;

/**
 * An account's compute units, in one line of its block. `loaded`: the first answer of GET /api/usage is in;
 * `interval`: minutes between automatic queries (0 = off).
 */
export function usageLine(u: AccountUsage | null | undefined, loaded: boolean, interval: number): string {
  if (!u && !loaded) return '余额：加载中…';
  if (!u) return interval ? '余额：等待第一次查询…' : '余额：自动刷新已关闭，点「刷新余额」查询';
  if (!u.ok) return u.auth_required ? '未登录：点「登录与凭证」登录这个账号' : `余额查询失败：${u.error || '-'}`;
  const balance = Number(u.balance);
  const parts = [`余额 ${fmtNum(balance)} CU`];
  if (u.rate != null) parts.push(`每小时消耗 ${fmtNum(u.rate)}`);
  parts.push(u.rate != null && u.rate > 0 ? `按当前消耗可用${fmtHours(balance / u.rate)}` : '未在消耗');
  if (u.active != null) parts.push(`活动中的机器 ${u.active} 台`);
  return parts.join(' · ');
}

/** The usage line is an error (red) when the query failed. */
export const usageFailed = (u: AccountUsage | null | undefined): boolean => !!u && !u.ok;

/** Where an account's grab is: rounds, what is being tried, the next round, the last error. `now` moves the countdown. */
export function grabText(s: Partial<AccountStatus> | null | undefined, now: number): string {
  const parts: string[] = [];
  if (s && isGrabbing(s)) {
    parts.push(`第 ${s.round || 0} 轮 · 第 ${s.attempts || 0} 次尝试`);
    if (s.current_try) parts.push(`正在尝试 ${s.current_try}`);
    else if (s.next_attempt_at) parts.push(`下一轮 ${fmtDuration((s.next_attempt_at - now) / 1000)} 后`);
    if (s.started_at) parts.push(`${fmtNear(s.started_at, { today: true, now })}开始`);
  }
  if (s?.last_error) parts.push(`最近错误：${s.last_error}`);
  return parts.join(' · ');
}

/** The grab line is an error (red) when the grab is over and left an error. */
export const grabFailed = (s: Partial<AccountStatus> | null | undefined): boolean => !isGrabbing(s) && !!s?.last_error;
