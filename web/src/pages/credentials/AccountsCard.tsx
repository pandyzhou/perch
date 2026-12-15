import { useEffect, useRef } from 'react';
import { api } from '../../api/client';
import type { AccountsAnswer } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { cx } from '../../lib/cx';
import { errorText } from '../../lib/errors';
import { phaseText } from '../../lib/phase';
import { accApi, addAccount, currentAccount, selectAccount } from '../../store/accounts';
import { confirmDialog } from '../../store/dialogs';
import { setAccounts, toast, usePanel } from '../../store/panel';
import { Button, Card, CardHead, Field, Input, Note, Row } from '../../ui';

/** One account to pick: a dot for what it is doing (idle, grabbing, holding) and its name; the shown one is honey. */
function Chip({ id, name, active }: { id: string; name: string; active: boolean }) {
  const status = usePanel((s) => s.statuses[id]);
  const phase = status?.phase || 'idle';
  return (
    <button
      type="button"
      data-part="account-chip"
      data-id={id}
      aria-pressed={active}
      title={phaseText(status)}
      onClick={() => { selectAccount(id); }}
      className={cx(
        'group/chip inline-flex items-center gap-2 px-3.5 py-1.5 border-3 border-ink rounded-none cursor-pointer',
        'font-bold text-[14px] leading-[1.2] tracking-[0] transition-[background-color,color,box-shadow,translate,rotate] duration-150',
        active
          ? 'bg-honey text-on-accent shadow-[4px_4px_0_var(--coral)] -rotate-[1.5deg] hover:shadow-[5px_5px_0_var(--coral)]'
          : 'bg-card text-ink shadow-[3px_3px_0_var(--shadow-ink)] hover:bg-honey hover:text-on-accent hover:shadow-[4px_4px_0_var(--shadow-ink)]',
      )}
    >
      <span
        data-part="account-dot"
        data-phase={phase}
        className={cx(
          'flex-none w-[11px] h-[11px] rounded-full border-2',
          active ? 'border-on-accent' : 'border-ink group-hover/chip:border-on-accent',
          phase === 'grabbing' ? 'bg-blue animate-mem-pulse' : phase === 'holding' ? 'bg-mint' : 'bg-dot-idle',
        )}
      />
      <span className="max-w-[180px] overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>
    </button>
  );
}

/** The card of the accounts: the list to pick from, the name of the shown one (saved when the field is left) and 删除. */
export function AccountsCard() {
  const accounts = usePanel((s) => s.accounts);
  const current = usePanel((s) => s.current);
  const cur = currentAccount(accounts, current);
  const add = useBusy();
  const del = useBusy();
  const name = useRef<HTMLInputElement>(null);

  // the field shows the shown account's name, unless it is being edited
  useEffect(() => {
    const el = name.current;
    if (cur && el && document.activeElement !== el) el.value = cur.name;
  }, [cur]);

  const rename = async (): Promise<void> => {
    const el = name.current;
    const s = usePanel.getState();
    const now = currentAccount(s.accounts, s.current);
    if (!el || !now) return;
    const value = el.value.trim();
    if (!value || value === now.name) { el.value = now.name; return; }
    try {
      const r = await api<AccountsAnswer>('PATCH', accApi(now.id, ''), { name: value });
      setAccounts(r.accounts);
      toast('已重命名', 'success');
    } catch (e) {
      el.value = now.name;
      toast(errorText(e), 'error');
    }
  };
  // `change` of the field: it is left (or Enter) with another text; React's onChange is every key
  const renameNow = useRef(rename);
  renameNow.current = rename;
  useEffect(() => {
    const el = name.current;
    const onChange = (): void => { void renameNow.current(); };
    el?.addEventListener('change', onChange);
    return () => { el?.removeEventListener('change', onChange); };
  }, []);

  const remove = (): Promise<void | undefined> => del.run(async () => {
    const s = usePanel.getState();
    const now = currentAccount(s.accounts, s.current);
    if (!now || now.is_default) return;
    if (!(await confirmDialog(`确定删除账号「${now.name}」？这个账号保存的登录凭证会一起删除。`))) return;
    const r = await api<AccountsAnswer>('DELETE', accApi(now.id, ''));
    setAccounts(r.accounts);
    toast(`已删除账号「${now.name}」`);
  });

  return (
    <Card>
      <CardHead title="账号">
        <Button id="btn-add-account" small ghost disabled={add.busy} onClick={() => { void add.run(addAccount); }}>+ 添加账号</Button>
      </CardHead>
      <Note small>账号只是一份 Colab 登录：「抢机」页的设置、插件和素材库都是所有账号共用的，新账号登录后就能在「抢机」页选它抢机。下面的登录设置作用于选中的账号。</Note>
      <div id="account-list" role="group" aria-label="选择账号" className="flex flex-wrap gap-2.5 mt-3 mb-[18px]">
        {(accounts ?? []).map((a) => <Chip key={a.id} id={a.id} name={a.name} active={a.id === current} />)}
      </div>
      <Row bottom flush>
        <Field label="账号名称" className="flex-1 min-w-[220px] max-w-[420px]">
          <Input id="acc-name" ref={name} maxLength={32} autoComplete="off" />
        </Field>
        <Button
          id="btn-acc-delete"
          variant="danger"
          small
          className="mb-1"
          disabled={!cur || cur.is_default || del.busy}
          title={cur?.is_default ? '默认账号不能删除' : ''}
          onClick={() => { void remove(); }}
        >
          删除这个账号
        </Button>
      </Row>
    </Card>
  );
}
