import { useState, type FormEvent } from 'react';
import { api } from '../../../api/client';
import { cx } from '../../../lib/cx';
import { errorText } from '../../../lib/errors';
import { accountTag } from '../../../lib/machines';
import {
  chosenRows, declaredVram, deployRows, deploySum, kindText, overMemoryAsk, plugGb, plugVram, variantLabel, type DeployRow,
} from '../../../lib/plugins';
import { confirmDialog } from '../../../store/dialogs';
import { toast, usePanel } from '../../../store/panel';
import { closePluginDialog, type DeployDialogSpec } from '../../../store/pluginDialogs';
import { Button, Checkbox, Dropdown, InlineLabel, InlineSelect, KindTag, Modal, ModalMessage, Note, Row } from '../../../ui';

/** Deploy the plugins chosen in a dialog on a machine, each on its own: the plugins that can be deployed, the variant of each, the memory they would need. */
export function DeployDialog({ d }: { d: DeployDialogSpec }) {
  const m = d.machine;
  const accounts = usePanel((s) => s.accounts);
  const used = declaredVram(m).used;
  const [rows, setRows] = useState<DeployRow[]>(() => deployRows(d.candidates, m, d.preselect));
  const [sending, setSending] = useState(false);
  const chosen = chosenRows(rows);
  const sum = deploySum(used, rows, m.vram_gb);
  const tag = accountTag(accounts, d.account);

  const close = (): void => { closePluginDialog(d.id); d.resolve(); };
  const edit = (id: string, patch: Partial<DeployRow>): void => { setRows((all) => all.map((r) => (r.plugin.id === id ? { ...r, ...patch } : r))); };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!chosen.length || sending) return;
    if (m.vram_gb != null && sum.over
      && !(await confirmDialog(overMemoryAsk(sum.total, m.vram_gb), { okText: '仍然部署' }))) return;
    setSending(true);
    const done: string[] = [];
    const failed: string[] = [];
    for (const r of chosen) {
      try {
        const res = await api<{ message: string }>('POST', '/api/plugins/deploy', {
          account: d.account, session: d.session, plugin: r.plugin.id, variant: r.plugin.variants.length ? r.variant : undefined,
        });
        done.push(res.message);
      } catch (err) {
        failed.push(`「${r.plugin.name}」：${errorText(err)}`);
      }
    }
    close();
    if (failed.length) toast(`部署失败 ${failed.join('；')}`, 'error');
    else toast(done.join('；'), 'success');
  };

  return (
    <Modal
      title={`在 ${d.session} 上部署插件`}
      wide
      scroll
      className="pd-modal"
      onClose={close}
      initialFocus={(box) => box.querySelector<HTMLElement>('input[type=checkbox]:not(:disabled)') ?? box.querySelector<HTMLElement>('[data-part=pd-cancel]')}
    >
      <form onSubmit={(e) => { void submit(e); }}>
        <ModalMessage>{`${m.label}${tag ? `（${tag}）` : ''}。可以选几个，各自部署；这台机器上已有的插件在它那一行「重新部署」。`}</ModalMessage>
        <div data-part="pd-list" className="pd-list grid gap-2.5 mt-1.5 mb-3">
          {rows.map((r) => {
            const p = r.plugin;
            const need = plugVram(p, r.variant);
            return (
              <div key={p.id} data-part="pd-row" data-plugin={p.id} data-off={r.reason ? 'true' : undefined}
                className="pd-row flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 bg-paper border-3 border-ink">
                <InlineLabel className="pd-pick m-0! font-black">
                  <Checkbox data-part="pd-check" disabled={!!r.reason} checked={r.checked} onChange={(e) => { edit(p.id, { checked: e.currentTarget.checked }); }} />
                  <span data-part="pd-name" className={cx('pd-name', r.reason && 'text-faint')}>{p.name}</span>
                </InlineLabel>
                <KindTag kind={p.kind}>{kindText(p.kind)}</KindTag>
                {p.variants.length > 0 && (
                  <InlineSelect text="规格" width="w-[190px] max-[640px]:w-[170px]" className="pd-variant">
                    <Dropdown
                      options={p.variants.map((v) => ({ value: v.id, label: variantLabel(v) }))}
                      value={r.variant}
                      onChange={(v) => { edit(p.id, { variant: v }); }}
                    />
                  </InlineSelect>
                )}
                <span data-part="pd-need" className="pd-need ml-auto max-[640px]:ml-0 tabular-nums muted text-muted font-bold text-[12px]">{need ? `声明 ${plugGb(need)}` : ''}</span>
                {r.reason && <p data-part="pd-why" className="pd-why error-text basis-full m-0 text-[12px] text-error-text [word-break:break-word]">{r.reason}</p>}
              </div>
            );
          })}
          {!d.candidates.length && (
            <Note>{d.anyEnabled ? '启用的插件都已经部署在这台机器上了。' : '还没有启用的插件：在下面「已安装的插件」里启用或安装一个。'}</Note>
          )}
        </div>
        <p
          data-part="pd-sum"
          data-over={sum.over ? 'true' : undefined}
          className={cx('pd-sum mt-1 mb-1.5 px-3 py-2 text-[13px] leading-normal border-3 border-ink', sum.over ? 'over bg-coral text-on-strong' : 'bg-card')}
        >
          {sum.text}
        </p>
        <Row end>
          <Button type="button" data-part="pd-cancel" onClick={close}>取消</Button>
          <Button type="submit" variant="primary" disabled={!chosen.length || sending}>部署</Button>
        </Row>
      </form>
    </Modal>
  );
}
