import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useBusy } from '../../lib/busy';
import { copyText } from '../../lib/clipboard';
import { accountTag, allMachines } from '../../lib/machines';
import {
  dotTitle, machineOnline, monButtons, monKey, monMachines, monStatus, panelHolds, probeIntervalOptions, probeShared, reportTitle,
  selectedMachine, tileDefs,
} from '../../lib/monitor';
import { useNow } from '../../lib/useNow';
import { usePanel } from '../../store/panel';
import { pickMonitored, saveProbeSettings } from '../../store/probe';
import {
  Button, Card, CardHead, Checkbox, Dropdown, InlineLabel, InlineSelect, MachinePicker, Modal, ModalMessage, Note, Output, Row, StateTag,
} from '../../ui';
import { addExternalMachine, installProbe, stopMonitoring } from './monitorActions';
import { MonitorTable } from './MonitorTable';
import { MonitorTile } from './MonitorTile';
import { TrendHost } from './TrendDialog';
import { openTrend } from './trend';

/** 监控 {name}: the code to run on a machine the panel did not create. The token is shown this once. */
function InstallCodeDialog({ name, code, onClose }: { name: string; code: string; onClose: () => void }) {
  const onSubmit = (e: FormEvent): void => { e.preventDefault(); onClose(); };
  return (
    <Modal title={`监控 ${name}`} wide onClose={onClose}>
      <form onSubmit={onSubmit}>
        <ModalMessage>在这台机器上运行下面的代码（Colab notebook 单元格，或 colab exec -s 会话名）。令牌只显示这一次。</ModalMessage>
        <Output code className="max-h-[320px]! mt-1! mb-2! text-[11px]!">{code}</Output>
        <Row end>
          <Button type="button" onClick={() => { void copyText(code); }}>复制代码</Button>
          <Button type="submit" variant="primary">完成</Button>
        </Row>
      </form>
    </Modal>
  );
}

/**
 * 「机器监控」: the state of the probe on the machine picked, its settings, a bar of tiles for the latest sample with a chart each, the time of
 * the last report, and the data table. A second machine adds the row of buttons to pick one. The words that follow the clock (the state tag, how
 * long ago the last report was, the dots) are drawn from `useNow()`, as the old page's one-second tick did.
 */
export function MonitorCard() {
  const accounts = usePanel((s) => s.accounts);
  const statuses = usePanel((s) => s.statuses);
  const probe = usePanel((s) => s.probe);
  const cfg = usePanel((s) => s.probeCfg);
  const monSel = usePanel((s) => s.monSel);
  const statusLoaded = usePanel((s) => s.statusLoaded);
  const probeLoaded = usePanel((s) => s.probeLoaded);
  const now = useNow();
  const [table, setTable] = useState(false);
  const [code, setCode] = useState<{ name: string; code: string } | null>(null);
  const install = useBusy();
  const external = useBusy();
  const stop = useBusy();

  const loading = !statusLoaded || !probeLoaded || !cfg;
  const list = useMemo(() => monMachines(accounts, probe, statuses), [accounts, probe, statuses]);
  const heldCount = useMemo(() => allMachines(accounts, statuses).length, [accounts, statuses]);
  const m = selectedMachine(list, monSel);
  const v = m ? probe[m.account] : probeShared(probe);
  const ours = panelHolds(m, statuses);
  const st = monStatus({ loading, m, v, ours, hasUrl: !!cfg?.public_url, heldCount, now });
  const btn = monButtons(loading, m, ours, reportTitle(cfg));
  const samples = useMemo(() => m?.samples ?? [], [m]);
  const interval = v?.interval_secs || 15;
  const tiles = useMemo(() => (st.empty == null ? tileDefs(samples, interval) : []), [st.empty, samples, interval]);
  const key = m ? monKey(m) : '';

  const items = loading ? [] : list.map((x) => {
    const held = statuses[x.account]?.machines.find((h) => h.name === x.session);
    const on = machineOnline(x, probe[x.account]?.interval_secs, now);
    return {
      key: monKey(x),
      ...(held ? { label: held.label } : {}),
      name: x.session,
      tag: held ? accountTag(accounts, x.account) : '外部',
      active: !!m && monKey(m) === monKey(x),
      dot: on == null ? 'idle' as const : on ? 'on' as const : 'off' as const,
      title: dotTitle(on),
    };
  });

  return (
    <Card data-part="monitor-card" className="monitor-card">
      <CardHead title="机器监控">
        <Row>
          <StateTag id="mon-state" kind={st.tag.kind || undefined}>{st.tag.text}</StateTag>
          <InlineLabel>
            <Checkbox id="probe-auto" checked={cfg?.auto_install ?? false} onChange={(e) => { void saveProbeSettings({ auto_install: e.target.checked }); }} /> 抢到后自动安装
          </InlineLabel>
          <InlineSelect text="上报间隔" width="w-[136px]">
            <Dropdown
              id="probe-interval"
              options={probeIntervalOptions(cfg?.interval_secs)}
              value={String(cfg?.interval_secs ?? 5)}
              onChange={(x) => { void saveProbeSettings({ interval_secs: Number(x) }); }}
            />
          </InlineSelect>
          <Button small id="btn-probe-install" hidden={btn.installHidden} disabled={btn.installDisabled || install.busy} title={btn.installTitle}
            onClick={() => { void install.run(installProbe); }}>{btn.installText}</Button>
          {/* never shown: the old page never took `hidden` off it either */}
          <Button small ghost id="btn-probe-external" hidden disabled={external.busy}
            onClick={() => { void external.run(async () => { const r = await addExternalMachine(); if (r) setCode(r); }); }}>监控其他机器</Button>
          <Button small variant="danger" id="btn-probe-stop" hidden={btn.stopHidden} disabled={stop.busy} title={btn.stopTitle}
            onClick={() => { void stop.run(stopMonitoring); }}>停止监控</Button>
          <Button small id="btn-mon-trend" onClick={() => { openTrend(); }}>历史趋势</Button>
        </Row>
      </CardHead>
      <MachinePicker id="mon-machines" label="监控的机器" hidden={loading || list.length < 2} items={items} onPick={pickMonitored} />
      <Note id="mon-empty" hidden={st.empty == null}>{st.empty ?? ''}</Note>
      <div id="mon-body" hidden={st.empty != null}>
        <div id="mon-grid" key={key} className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-[18px]">
          {tiles.map((d) => <MonitorTile key={d.key} d={d} />)}
        </div>
        <div data-part="row" className="flex flex-wrap items-center justify-between gap-3.5 mt-3.5">
          <span id="mon-updated" className="muted text-muted font-bold text-[12px]">{st.updated}</span>
          <Button small ghost id="btn-mon-table" aria-expanded={table} onClick={() => { setTable((o) => !o); }}>{table ? '收起数据表' : '数据表'}</Button>
        </div>
        <div id="mon-table-wrap" hidden={!table} className="mt-3 overflow-x-auto">
          {table && m && <MonitorTable samples={samples} />}
        </div>
      </div>
      <TrendHost />
      {code && <InstallCodeDialog name={code.name} code={code.code} onClose={() => { setCode(null); }} />}
    </Card>
  );
}
