import { useMemo } from 'react';
import type { PluginMachine } from '../../../api/types';
import { cx } from '../../../lib/cx';
import { useBusy } from '../../../lib/busy';
import { accountTag, machineKey } from '../../../lib/machines';
import {
  agentChip, agentNote, declaredVram, liveVramLine, pluginById,
  type MeterLevel,
} from '../../../lib/plugins';
import { liveVram } from '../../../lib/probe';
import { usePanel } from '../../../store/panel';
import { openDeployDialog } from '../../../store/pluginDialogs';
import { Button, Card, CardHead, Chip, Meter, Note, StateTag } from '../../../ui';
import { restartAgent } from './actions';
import { InstanceRow } from './InstanceRow';

/** One line of GPU memory: its name, a bar and the words (the old `.pm-vram`). */
function VramLine({ part, name, meter, level, width, text, title, dim, className }: {
  part: string; name: string; meter: boolean; level: MeterLevel; width: string; text: string; title?: string; dim?: boolean; className?: string;
}) {
  return (
    <div data-part={part} className={cx('pm-vram flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px]', dim === undefined ? 'mt-2.5' : 'mt-1.5', className)}>
      <span className="pm-vram-k text-[12px] tracking-[.06em] text-muted">{name}</span>
      <Meter data-part="pm-vram-meter" hidden={!meter} level={level} width={width} className="flex-[0_1_220px] min-w-[100px]" />
      <span data-part="pm-vram-text" title={title ?? ''} className={cx('pm-vram-text tabular-nums', dim && 'muted text-muted font-bold')}>{text}</span>
    </div>
  );
}

/** A machine's block: its head with the agent's state, the memory the plugins declare and what the GPU really holds, and the deployments. */
function MachineBlock({ m }: { m: PluginMachine }) {
  const accounts = usePanel((s) => s.accounts);
  const probe = usePanel((s) => s.probe[m.account]);
  const plugins = usePanel((s) => s.plugins?.plugins);
  const tag = accountTag(accounts, m.account);
  const chip = agentChip(m);
  const note = agentNote(m);
  const declared = declaredVram(m);
  const live = liveVram(probe, m.session, Date.now());
  const liveLine = liveVramLine(live);
  const updateBtn = useBusy();
  const deployBtn = useBusy();
  return (
    <div
      role="group"
      data-part="pm-machine"
      data-key={machineKey(m.account, m.session)}
      aria-label={[m.label, m.session, tag].filter(Boolean).join(' ')}
      className="pm-machine not-first:mt-[18px] not-first:pt-[18px] not-first:border-t-[3px] not-first:border-dashed not-first:border-ink"
    >
      <div className="pm-head flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span data-part="held-label" className="held-label text-[17px] leading-[1.3]">{m.label}</span>
        <span data-part="held-name" className="held-name mono font-mono text-[12px] font-semibold text-muted">{m.session}</span>
        <Chip data-part="held-acc">{tag}</Chip>
        <StateTag data-part="pm-agent" kind={chip.kind || undefined} className="pm-agent">{chip.text}</StateTag>
        <div data-part="row" className="pm-buttons flex flex-wrap items-center gap-2.5 ml-auto max-[640px]:ml-0">
          <Button small data-part="pm-update" hidden={!m.agent.outdated} disabled={m.agent.installing || updateBtn.busy}
            onClick={() => { void updateBtn.run(() => restartAgent(m.account, m.session)); }}>更新代理程序</Button>
          <Button small variant="primary" data-part="pm-deploy" disabled={deployBtn.busy}
            onClick={() => { void deployBtn.run(() => openDeployDialog(m.account, m.session)); }}>部署插件</Button>
        </div>
      </div>
      <VramLine part="pm-vram-declared" name="插件声明" meter={declared.meter} level={declared.level} width={declared.width} text={declared.text} title={declared.title} />
      {/* what the GPU really holds, from the monitoring probe: apart from the plugins' declared figures */}
      <VramLine part="pm-vram-live" name="实际占用" meter={liveLine.meter} level={liveLine.level} width={liveLine.width} text={liveLine.text} dim={!live} className="pm-live" />
      <p data-part="pm-agent-note" hidden={!note} className="pm-agent-note mt-2 mb-0 text-[12px] text-muted">{note}</p>
      <div data-part="pm-insts" className="pm-insts grid gap-3.5 mt-3">
        {m.instances.map((i) => (
          <InstanceRow key={i.plugin} m={m} inst={i} webUi={pluginById(plugins, i.plugin)?.web_ui?.title ?? null} />
        ))}
      </div>
      <Note small data-part="pm-none" hidden={m.instances.length > 0} className="pm-none">还没有部署插件：点「部署插件」选择要部署的。</Note>
    </div>
  );
}

/** 「机器上的插件」: every held machine with what runs on it. */
export function MachinesCard() {
  const machines = usePanel((s) => s.machines);
  const list = useMemo(() => machines ?? [], [machines]);
  return (
    <Card className="pm-card">
      <CardHead title="机器上的插件">
        <span className="muted text-muted font-bold text-[12px]">一台机器可以部署几个插件，各自部署、各自停止</span>
      </CardHead>
      <Note id="pm-empty" hidden={!machines || machines.length > 0}>没有持有的机器：抢到机器后，在这里选择要部署的插件。</Note>
      <div id="pm-list" data-part="pm-list" className="pm-list">
        {!machines && <Note className="pm-loading">加载中…</Note>}
        {list.map((m) => <MachineBlock key={machineKey(m.account, m.session)} m={m} />)}
      </div>
    </Card>
  );
}
