import { useState } from 'react';
import type { Instance, PluginMachine } from '../../../api/types';
import { cx } from '../../../lib/cx';
import { useBusy } from '../../../lib/busy';
import { openPluginUi } from '../../../lib/pluginUi';
import { errorLines, instanceKind, instancePhaseText, instanceTimes } from '../../../lib/plugins';
import { openLogDialog } from '../../../store/pluginDialogs';
import { Button, Meter, StateTag, Tag } from '../../../ui';
import { redeploy, stopInstance } from './actions';

/** One plugin deployed on a machine: its state, progress, error and buttons. */
export function InstanceRow({ m, inst: i, webUi }: { m: PluginMachine; inst: Instance; webUi: string | null }) {
  const [full, setFull] = useState(false);
  const redeployBtn = useBusy();
  const stopBtn = useBusy();
  const deploying = i.phase === 'deploying';
  const lines = errorLines(i.error);
  const failed = i.phase === 'failed' && lines.length > 0;
  const times = instanceTimes(i);
  const kind = instanceKind(i);
  // the address, as the old ComfyUI card showed it
  const openTitle = i.url ? `${webUi ? `打开 ${webUi}：` : ''}${location.origin}${i.url}` : '';
  return (
    <div
      data-part="pm-inst"
      data-plugin={i.plugin}
      data-phase={i.phase}
      className={cx(
        'pm-inst min-w-0 px-3 pt-2.5 pb-3 border-3 border-ink',
        i.phase === 'ready' ? 'bg-paper shadow-[4px_4px_0_var(--mint)]'
          : i.phase === 'deploying' ? 'bg-tint-blue shadow-[4px_4px_0_var(--blue)]'
            : i.phase === 'failed' ? 'bg-tint-red shadow-[4px_4px_0_var(--coral)]' : 'bg-paper shadow-hard-sm',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span data-part="pm-inst-name" className="pm-inst-name text-[16px] font-black [word-break:break-all]">{i.name}</span>
        <Tag data-part="pm-variant" hidden={!i.variant} className="pm-variant">{i.variant_name || i.variant}</Tag>
        <StateTag data-part="pm-phase" kind={kind || undefined} className="pm-phase">{instancePhaseText(i)}</StateTag>
        <div data-part="row" className="pm-inst-buttons flex flex-wrap items-center gap-2 ml-auto max-[640px]:ml-0">
          <Button small compact variant="primary" data-part="pm-open" hidden={!i.url || (!!i.comfy_workflow && (i.phase !== 'ready' || !i.connected))} title={openTitle}
            onClick={() => { if (i.url) openPluginUi(i.url); }}>打开界面</Button>
          <Button small compact data-part="pm-log" onClick={() => { openLogDialog(m.account, m.session, i.plugin); }}>日志</Button>
          <Button small compact data-part="pm-redeploy" disabled={redeployBtn.busy}
            onClick={() => { void redeployBtn.run(() => redeploy(m.account, m.session, i.plugin)); }}>重新部署</Button>
          <Button small compact variant="danger" data-part="pm-stop" disabled={stopBtn.busy}
            onClick={() => { void stopBtn.run(() => stopInstance(m.account, m.session, i.plugin, i.name)); }}>停止</Button>
        </div>
      </div>
      <p data-part="pm-changed" hidden={!i.changed} className="pm-changed inline-block mt-2 mb-0 px-2 py-px text-[12px] bg-honey text-on-accent border-2 border-ink">插件已修改，重新部署后生效</p>
      <p data-part="pm-settings-changed" hidden={!i.settings_changed} className="pm-changed pm-settings-changed inline-block mt-2 mb-0 ml-2 px-2 py-px text-[12px] bg-honey text-on-accent border-2 border-ink">设置改过了，重新部署后生效</p>
      <div data-part="pm-step" hidden={!deploying} className="pm-step flex justify-between gap-3 mt-2.5 mb-1.5 text-[13px] [word-break:break-word]">
        <span data-part="pm-step-text" className="pm-step-text">{i.step || '-'}</span>
        <span data-part="pm-pct" className="pm-pct flex-none tabular-nums text-muted font-bold text-[12px]">{i.progress != null ? `${Math.round(i.progress)}%` : ''}</span>
      </div>
      <Meter data-part="pm-meter" hidden={!deploying} busy={i.progress == null} width={`${i.progress != null ? i.progress : 100}%`} className="pm-meter" />
      <div data-part="pm-error" hidden={!failed} className="pm-error flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5 mt-2">
        <span data-part="pm-error-line" className="pm-error-line error-text flex-[1_1_200px] min-w-0 text-[13px] text-error-text [word-break:break-word]">{lines.length ? lines[lines.length - 1] : ''}</span>
        {/* the old rule for a smaller button lost to `button.small`: it is a plain small one */}
        <Button small ghost data-part="pm-error-more" hidden={lines.length < 2} onClick={() => { setFull(!full); }}>{full ? '收起' : '展开'}</Button>
        <pre data-part="pm-error-full" hidden={!full}
          className="pm-error-full basis-full max-h-60 overflow-auto mt-1 mb-0 px-2.5 py-2 font-mono text-[12px] font-semibold whitespace-pre-wrap [word-break:break-word] bg-card border-2 border-ink">{i.error || ''}</pre>
      </div>
      <p data-part="pm-times" className="pm-times mt-2 mb-0 text-muted font-bold text-[12px] empty:hidden">{times}</p>
    </div>
  );
}
