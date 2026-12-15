// Formatting helpers shared by the pages (the same words as static/app.js).

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** A moment as the browser writes dates; "-" when there is none. */
export function fmtTime(ms: number | null | undefined): string {
  return ms ? new Date(ms).toLocaleString() : '-';
}

/** A length of time in Chinese: "1 小时 5 分", "3 分 20 秒", "7 秒". */
export function fmtDuration(sec: number): string {
  const s0 = Math.max(0, Math.round(sec));
  const h = Math.floor(s0 / 3600);
  const m = Math.floor((s0 % 3600) / 60);
  const s = s0 % 60;
  if (h) return `${h} 小时 ${m} 分`;
  if (m) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

/**
 * A recent moment in few characters: its time of day, after "昨天" or a date such as "12/9" when it was
 * not today. `seconds` adds the seconds, `today` says "今天" as well. `now` is for tests.
 */
export function fmtNear(
  ms: number,
  { seconds = false, today = false, now = Date.now() }: { seconds?: boolean; today?: boolean; now?: number } = {},
): string {
  const d = new Date(ms);
  const midnight = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(ms)) / 86400000);
  let day = `${d.getMonth() + 1}/${d.getDate()} `;
  if (days === 0) day = today ? '今天 ' : '';
  else if (days === 1) day = '昨天 ';
  return `${day}${pad2(d.getHours())}:${pad2(d.getMinutes())}${seconds ? `:${pad2(d.getSeconds())}` : ''}`;
}

/** A number in the browser's grouping, with at most `digits` decimals ("2,114.18"). */
export function fmtNum(v: number, digits = 2): string {
  return Number(v).toLocaleString(undefined, { maximumFractionDigits: digits });
}

/** A rough span of hours: "约 3.5 小时", "约 2.1 天" from 48 hours, "约 20 分钟" under one. */
export function fmtHours(h: number): string {
  if (h >= 48) return `约 ${fmtNum(h / 24, 1)} 天`;
  if (h >= 1) return `约 ${fmtNum(h, 1)} 小时`;
  return `约 ${Math.max(1, Math.round(h * 60))} 分钟`;
}

/** The top bar's note on the Colab CLI: "· colab <version as the CLI says it>", empty without one. */
export function cliVersionText(cliVersion: string | null | undefined): string {
  return cliVersion ? `· colab ${cliVersion}` : '';
}
