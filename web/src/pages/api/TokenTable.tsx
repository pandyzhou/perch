import { cx } from '../../lib/cx';
import { fmtNear } from '../../lib/format';
import type { OpenaiToken } from '../../api/types';
import { Button, Note, StateTag } from '../../ui';
import { useText } from './format';

const HEADS = ['名称', '令牌', '创建', '最近使用', '今天', '30 天', '状态', ''];

// A cell: a table cell on a wide screen; on a narrow one every row is a block and each value follows its name
// (the `data-label`, drawn before it). The name and the buttons have no label.
const cell = [
  'px-2.5 py-2 border-t-[3px] border-ink align-middle',
  'max-[640px]:flex max-[640px]:justify-between max-[640px]:gap-3 max-[640px]:px-0 max-[640px]:py-[3px] max-[640px]:border-t-0',
  'max-[640px]:bg-transparent!',
];
const labelled = 'max-[640px]:text-right max-[640px]:before:content-[attr(data-label)] max-[640px]:before:flex-none max-[640px]:before:text-ghost max-[640px]:before:text-[12px]';

interface Handlers {
  onUsage: (t: OpenaiToken) => void;
  onRename: (t: OpenaiToken) => void;
  onRevoke: (t: OpenaiToken) => void;
  onDelete: (t: OpenaiToken) => void;
}

function TokenRow({ t, open, h }: { t: OpenaiToken; open: boolean; h: Handlers }) {
  const revoked = !!t.revoked_at;
  const u = t.usage;
  return (
    <tr
      data-part="api-tok"
      data-id={t.id}
      data-open={open ? 'true' : undefined}
      className={cx(
        'api-tok group/tok cursor-pointer even:*:bg-paper hover:*:bg-tint-blue',
        revoked && 'revoked',
        // the old sheet kept the underline of an open row on a narrow screen too, except on an even or a hovered row
        open && 'open *:shadow-[inset_0_-3px_0_var(--honey)] max-[640px]:even:*:shadow-none max-[640px]:hover:*:shadow-none max-[640px]:outline-3 max-[640px]:outline-honey max-[640px]:-outline-offset-3',
        'max-[640px]:block max-[640px]:p-2.5 max-[640px]:border-t-[3px] max-[640px]:border-ink max-[640px]:first:border-t-0 max-[640px]:even:bg-paper',
      )}
      onClick={(e) => { if (!(e.target as Element).closest('button')) h.onUsage(t); }}
    >
      <td data-part="api-name" data-label="名称" className={cx('api-name', ...cell, 'font-black [word-break:break-word] max-[640px]:text-[16px] max-[640px]:text-left max-[640px]:before:content-none', revoked && 'opacity-60 line-through')}>{t.name}</td>
      <td data-part="api-prefix" data-label="令牌" className={cx('api-prefix', ...cell, labelled, 'font-mono whitespace-nowrap', revoked && 'opacity-60 line-through')}>{`${t.prefix}…`}</td>
      <td data-label="创建" className={cx(...cell, labelled)}>{t.created ? fmtNear(t.created, { today: true }) : '-'}</td>
      <td data-label="最近使用" className={cx(...cell, labelled)}>{t.last_used ? fmtNear(t.last_used, { today: true }) : '从未'}</td>
      <td data-part="api-use" data-label="今天" className={cx('api-use', ...cell, labelled, 'whitespace-nowrap tabular-nums')}>{useText(u?.today)}</td>
      <td data-part="api-use" data-label="30 天" className={cx('api-use', ...cell, labelled, 'whitespace-nowrap tabular-nums')}>{useText(u?.last30)}</td>
      <td data-part="api-state" data-label="状态" className={cx('api-state', ...cell, labelled)}>
        <StateTag kind={revoked ? 'err' : 'ok'}>{revoked ? '已吊销' : '使用中'}</StateTag>
      </td>
      {/* narrow screen: 8 px of room above the buttons, which the old style sheet lost on an even row and on a hovered one */}
      <td data-part="api-ops-cell" data-label="" className={cx('ops', ...cell,
        'max-[640px]:pt-2 max-[640px]:group-even/tok:pt-[3px] max-[640px]:group-hover/tok:pt-[3px] max-[640px]:text-right max-[640px]:before:content-none')}>
        <div data-part="api-ops" className="api-ops flex flex-wrap justify-end gap-1.5 max-[640px]:w-full">
          <Button small onClick={() => h.onUsage(t)}>用量</Button>
          <Button small onClick={() => h.onRename(t)}>改名</Button>
          {revoked
            ? <Button small variant="danger" onClick={() => h.onDelete(t)}>删除记录</Button>
            : <Button small variant="danger" onClick={() => h.onRevoke(t)}>吊销</Button>}
        </div>
      </td>
    </tr>
  );
}

/** The tokens: name, the start of the secret, when made and last used, today's and 30 days' usage, state, buttons. A row opens its per-day usage. */
export function TokenTable({ tokens, usageId, ...h }: { tokens: OpenaiToken[]; usageId: string | null } & Handlers) {
  if (!tokens.length) {
    return <Note bare className="api-empty m-0">还没有令牌：点「新建令牌」，把令牌填进其他程序里。</Note>;
  }
  return (
    <>
      <div data-part="api-table-wrap" className="api-table-wrap overflow-x-auto">
        <table className="api-table w-full border-collapse border-4 border-ink text-[13px] max-[640px]:block">
          <thead className="max-[640px]:hidden">
            <tr>
              {HEADS.map((x, i) => <th key={i} className="px-2.5 py-2 text-left whitespace-nowrap bg-ink text-card">{x}</th>)}
            </tr>
          </thead>
          <tbody className="max-[640px]:block">
            {tokens.map((t) => <TokenRow key={t.id} t={t} open={usageId === t.id} h={h} />)}
          </tbody>
        </table>
      </div>
      <Note bare small className="api-legend mt-2 mb-0">今天、30 天一栏里依次是：请求数 / 输入 token / 输出 token。点一行看每天的用量。</Note>
    </>
  );
}
