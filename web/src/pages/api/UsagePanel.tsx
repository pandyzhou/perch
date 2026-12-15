import type { OpenaiDay } from '../../api/types';
import { cx } from '../../lib/cx';
import { Button, Sub } from '../../ui';
import { num } from './format';

/** One token's usage day by day (the newest first): requests, failures, tokens in and out. A day without requests is grey. */
export function UsagePanel({ name, days, onClose }: { name: string; days: OpenaiDay[]; onClose: () => void }) {
  const th = 'px-2 py-1.5 text-left not-first:text-right bg-ink text-card';
  return (
    <>
      <div data-part="api-usage-head" className="api-usage-head flex flex-wrap items-center justify-between gap-3 mb-1.5">
        <Sub>{`用量：${name}（最近 30 天）`}</Sub>
        <Button small ghost data-part="api-usage-close" onClick={onClose}>关闭</Button>
      </div>
      <div data-part="api-days-wrap" className="api-days-wrap max-h-[360px] overflow-auto">
        <table className="mon-table api-days w-full border-collapse border-[3px] border-ink text-[12px] tabular-nums">
          <thead>
            <tr>
              {['日期', '请求', '失败', '输入 token', '输出 token'].map((x) => <th key={x} className={th}>{x}</th>)}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day} className={cx(d.requests ? '' : 'zero', 'even:*:bg-paper', !d.requests && '*:text-ghost')}>
                {[d.day, num(d.requests), num(d.errors), num(d.prompt_tokens), num(d.completion_tokens)].map((x, i) => (
                  <td key={i} className="px-2 py-[5px] border-t-2 border-ink not-first:text-right">{x}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
