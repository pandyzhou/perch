import { useRef } from 'react';
import type { Account, Candidate, Meta } from '../../api/types';
import {
  KIND_CHOICES, accountChoices, defaultAccountId, moveRow, ownerOf, removeRow, replaceRow, shapeOptions, withKind, withShape,
} from '../../lib/candidates';
import { cx } from '../../lib/cx';
import { editCandidates } from '../../store/config';
import { Button, Checkbox, Dropdown, Table, Th, type DropdownOption } from '../../ui';
import { ShapeCell } from './ShapeCell';

const opts = (list: ReadonlyArray<readonly [string, string]>): DropdownOption[] => list.map(([value, label]) => ({ value, label }));

// A cell: a table cell on a wide screen; on a narrow one every row is a block of a grid (the areas below) with no
// padding of its own and no stripe on its cells.
const td = [
  'p-2.5 border-t-[3px] border-ink first:text-[18px] first:font-black first:w-11',
  'max-[640px]:p-0 max-[640px]:border-t-0 max-[640px]:w-auto! max-[640px]:bg-transparent!',
];
// A row of the table: on a narrow screen a block of a grid whose areas are the cells' (`grid-area` below).
const ROW = cx(
  'even:*:bg-paper',
  'max-[640px]:grid max-[640px]:grid-cols-[32px_minmax(0,1fr)_auto] max-[640px]:gap-x-2 max-[640px]:gap-y-2.5 max-[640px]:items-center',
  "max-[640px]:[grid-template-areas:'num_acct_acct'_'kind_kind_kind'_'model_model_model'_'en_en_ops']",
  'max-[640px]:p-2.5 max-[640px]:border-t-[3px] max-[640px]:border-ink max-[640px]:first:border-t-0 max-[640px]:even:bg-paper',
);
const SELECT = 'min-w-[120px] max-[640px]:min-w-0';

function CandRow({ c, i, count, accounts, meta }: {
  c: Candidate;
  i: number;
  count: number;
  accounts: readonly Account[] | null;
  meta: Meta | null;
}) {
  const en = useRef<HTMLInputElement>(null);
  const defaultId = defaultAccountId(accounts);
  const owner = ownerOf(c, defaultId);
  const change = (next: (list: Candidate[]) => Candidate[]): void => { editCandidates(next); };
  const set = (fn: (row: Candidate) => Candidate): void => {
    change((list) => { const row = list[i]; return row ? replaceRow(list, i, fn(row)) : list; });
  };
  return (
    <tr
      data-part="cand-row"
      className={ROW}
    >
      <td data-part="cand-num" className={cx(...td, 'max-[640px]:[grid-area:num]')}>{i + 1}</td>
      <td data-part="cand-acct" className={cx(...td, 'max-[640px]:[grid-area:acct] max-[640px]:min-w-0')}>
        <Dropdown
          className={SELECT}
          options={opts(accountChoices(accounts, owner))}
          value={owner}
          onChange={(v) => { set((r) => ({ ...r, account: v })); }}
        />
      </td>
      <td data-part="cand-kind" className={cx(...td, 'max-[640px]:[grid-area:kind] max-[640px]:min-w-0')}>
        <Dropdown
          className={SELECT}
          options={opts(KIND_CHOICES)}
          value={c.kind}
          onChange={(v) => { set((r) => withKind(r, v, meta)); }}
        />
      </td>
      <td data-part="cand-model" className={cx(...td, 'max-[640px]:[grid-area:model] max-[640px]:min-w-0')}>
        <ShapeCell row={c} options={opts(shapeOptions(c.kind, meta))} onPick={(v) => { set((r) => withShape(r, v)); }} />
      </td>
      <td data-part="cand-en" className={cx(...td, 'max-[640px]:[grid-area:en] max-[640px]:flex max-[640px]:items-center max-[640px]:gap-2 max-[640px]:whitespace-nowrap')}>
        <Checkbox ref={en} checked={c.enabled} onChange={(e) => { set((r) => ({ ...r, enabled: e.target.checked })); }} />
        {/* the table header is hidden on a phone, so the check box carries its own label (shown there only) */}
        <span data-part="cand-en-label" className="hidden max-[640px]:inline font-bold cursor-pointer" onClick={() => { en.current?.click(); }}>启用</span>
      </td>
      <td data-part="cand-ops" className={cx(...td, 'whitespace-nowrap text-right max-[640px]:[grid-area:ops]')}>
        <Button small tiny ghost className="ml-1.5" title="上移" disabled={i === 0} onClick={() => { change((l) => moveRow(l, i, -1)); }}>↑</Button>
        <Button small tiny ghost className="ml-1.5" title="下移" disabled={i === count - 1} onClick={() => { change((l) => moveRow(l, i, 1)); }}>↓</Button>
        <Button small tiny ghost className="ml-1.5" title="删除" onClick={() => { change((l) => removeRow(l, i)); }}>✕</Button>
      </td>
    </tr>
  );
}

/** The candidate rows: number, account, type, model (with its 「i」), 启用, and ↑ ↓ ✕. On a phone every row is a block. */
export function CandidateTable({ list, accounts, meta }: { list: readonly Candidate[] | null; accounts: readonly Account[] | null; meta: Meta | null }) {
  return (
    <Table data-part="cand-table" className="max-[640px]:block">
      <thead className="max-[640px]:hidden">
        <tr>{['#', '账号', '类型', '型号', '启用', ''].map((x, i) => <Th key={i}>{x}</Th>)}</tr>
      </thead>
      <tbody id="cand-list" className="max-[640px]:block">
        {list && !list.length && (
          <tr data-part="cand-empty-row" className={ROW}>
            <td colSpan={6} data-part="cand-empty" className={cx(...td, 'text-muted font-bold max-[640px]:[grid-column:1/-1]')}>还没有候选机型，点右上角「添加」</td>
          </tr>
        )}
        {list?.map((c, i) => <CandRow key={i} c={c} i={i} count={list.length} accounts={accounts} meta={meta} />)}
      </tbody>
    </Table>
  );
}
