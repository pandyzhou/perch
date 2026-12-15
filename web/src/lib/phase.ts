import type { AccountStatus } from '../api/types';

const PHASE_TEXT: Record<string, string> = { idle: '空闲', grabbing: '抢机中', holding: '已持有机器' };

/** What an account is doing, in words: "已持有 2 台机器 · 保活中", "抢机中 · 已持有 1 台 · 保活中" (phaseText of the old app.js). */
export function phaseText(s: Partial<AccountStatus> | null | undefined): string {
  const phase = s?.phase || 'idle';
  const list = s?.machines ?? [];
  let text = PHASE_TEXT[phase] ?? phase;
  if (!list.length) return text;
  if (phase === 'holding' && list.length > 1) text = `已持有 ${list.length} 台机器`;
  if (phase === 'grabbing') text += ` · 已持有 ${list.length} 台`;
  const alive = list.filter((m) => m.keepalive_active).length;
  return text + (alive === list.length ? ' · 保活中' : alive ? ` · ${alive} 台保活中` : ' · 保活未运行');
}
