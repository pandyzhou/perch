import { useMemo } from 'react';
import type { Held } from '../../lib/machines';
import { accountTag, allMachines, machineKey } from '../../lib/machines';
import { useBusy } from '../../lib/busy';
import { cx } from '../../lib/cx';
import { colabLink, heldFacts, heldPlugins, vramText } from '../../lib/held';
import { machineOf } from '../../lib/plugins';
import { openPluginUi } from '../../lib/pluginUi';
import { liveVram } from '../../lib/probe';
import { useNow } from '../../lib/useNow';
import { usePanel } from '../../store/panel';
import { openDeployDialog } from '../../store/pluginDialogs';
import { Button, Card, CardTitle, Chip, Meter, Note } from '../../ui';
import { forgetMachine, releaseMachine, toggleKeepalive } from './actions';

// the facts of a block: a few short parts after each other, and a dot between those that say something (the old `.held-item dd > span`)
const PARTS = [
  '[&>span]:inline-block [&>span]:mr-[.45em] [&>span]:whitespace-nowrap [&>span:empty]:hidden',
  '[&>span:not(:empty):has(~span:not(:empty))]:after:content-["·"] [&>span:not(:empty):has(~span:not(:empty))]:after:ml-[.45em]',
  '[&>span:not(:empty):has(~span:not(:empty))]:after:text-ink',
].join(' ');
const DT = 'pt-px text-[12px] tracking-[.06em] uppercase text-muted';
const DD = 'm-0 [word-break:break-word]';

/** The plugins on a machine, one entry each: its state, the button to its interface, the step with a bar, the last line of an error. */
function HeldPlugins({ account, session }: { account: string; session: string }) {
  const machines = usePanel((s) => s.machines);
  const parts = heldPlugins(machineOf(machines, account, session));
  if (!parts.length) return <span className="muted text-muted font-bold">未部署</span>;
  return (
    <>
      {parts.map((p) => (
        <div key={p.plugin} data-part="held-inst" data-plugin={p.plugin} className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className={cx('font-bold [word-break:break-word]', p.bad && 'text-error-text')}>{p.text}</span>
            {p.url && (
              <Button
                small
                ghost
                className="px-2.5! py-0.5! not-hover:shadow-[2px_2px_0_var(--shadow-ink)]"
                onClick={() => { openPluginUi(p.url); }}
              >
                打开界面
              </Button>
            )}
          </div>
          {p.deploying && (
            <>
              <div data-part="held-inst-step" className="flex justify-between gap-3 max-w-[320px] mt-1 text-[12px]">
                <span className="text-[10px]">{p.step || '部署中'}</span>
                <span className="muted text-[10px] text-muted font-bold">{p.progress != null ? `${Math.round(p.progress)}%` : ''}</span>
              </div>
              <Meter data-part="held-inst-meter" busy={p.progress == null} width={p.progress != null ? `${p.progress}%` : '100%'} className="h-2! mt-[3px] max-w-[320px] flex-none" />
            </>
          )}
          {p.error && <div data-part="held-inst-error" className="text-[12px] text-error-text mt-[3px] [word-break:break-word]">{`部署失败：${p.error}`}</div>}
        </div>
      ))}
    </>
  );
}

/** One held machine: its model, session and account with the link to its Colab page, two lines of facts, the plugins on it, and the buttons that act on it alone. */
function HeldItem({ m, now }: { m: Held; now: number }) {
  const accounts = usePanel((s) => s.accounts);
  const machines = usePanel((s) => s.machines);
  const probe = usePanel((s) => s.probe[m.account]);
  const tag = accountTag(accounts, m.account);
  const facts = heldFacts(m, now);
  const link = colabLink(m.url);
  const live = liveVram(probe, m.name, now);
  const deploy = useBusy();
  const release = useBusy();
  const toggle = useBusy();
  const forget = useBusy();
  const known = !!machines;
  return (
    <div
      role="group"
      aria-label={[m.label, m.name, tag].filter(Boolean).join(' ')}
      data-part="held-item"
      data-key={machineKey(m.account, m.name)}
      className="held-item not-first:mt-4 not-first:pt-4 not-first:border-t-[3px] not-first:border-dashed not-first:border-ink"
    >
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span data-part="held-label" className="text-[17px] leading-[1.3]">{m.label}</span>
        <span data-part="held-name" className="mono font-mono text-[12px] font-semibold text-muted">{m.name}</span>
        <Chip data-part="held-acc">{tag}</Chip>
        <a
          data-part="held-url"
          href={link.href ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto whitespace-nowrap @max-[380px]:ml-0 not-[[href]]:text-muted not-[[href]]:no-underline not-[[href]]:hover:text-on-accent-muted"
        >
          {link.text}
        </a>
      </div>
      <dl className="kv grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 mt-2 mb-0">
        <dt className={DT}>已持有</dt>
        <dd className={cx(DD, PARTS)}>
          <span data-part="held-since">{facts.since}</span>
          <span data-part="held-got" title={facts.gotTitle}>{facts.got}</span>
        </dd>
        <dt className={DT}>保活</dt>
        <dd className={cx(DD, PARTS)}>
          <span data-part="held-keepalive">{facts.keepalive}</span>
          <span data-part="held-fail" className="error-text text-error-text">{facts.fail}</span>
          <span data-part="held-last">{facts.last}</span>
          <span data-part="held-next">{facts.next}</span>
        </dd>
        <dt data-part="held-plugins-dt" hidden={!known} className={DT}>插件</dt>
        <dd data-part="held-plugins" hidden={!known} className={cx(DD, 'grid gap-2 min-w-0')}>
          {known && <HeldPlugins account={m.account} session={m.name} />}
        </dd>
        <dt data-part="held-vram-dt" hidden={!live} className={DT}>显存</dt>
        <dd data-part="held-vram" hidden={!live} title={live ? '监控探针测得的显存占用' : undefined} className={cx(DD, PARTS)}>
          {live && <span>{vramText(live)}</span>}
        </dd>
      </dl>
      <div data-part="row" className="flex flex-wrap items-center gap-2.5 mt-3">
        <Button small variant="primary" data-part="held-deploy" disabled={deploy.busy}
          onClick={() => { void deploy.run(() => openDeployDialog(m.account, m.name)); }}>部署插件</Button>
        <Button small variant="danger" disabled={release.busy}
          onClick={() => { void release.run(() => releaseMachine(m.account, m, m.name)); }}>释放机器</Button>
        <Button small data-part="held-toggle" title="停止后机器仍保留，但空闲时可能被 Colab 回收" disabled={toggle.busy}
          onClick={() => { void toggle.run(() => toggleKeepalive(m.account, m.name, m.keepalive_active)); }}>{facts.toggle}</Button>
        <Button small ghost title="不调用 colab stop，只从面板移除" disabled={forget.busy}
          onClick={() => { void forget.run(() => forgetMachine(m.account, m.name)); }}>仅从面板移除</Button>
      </div>
    </div>
  );
}

/** 「持有的机器」: a block for each held machine of every account (one that is released goes from the list). */
export function HeldCard() {
  const accounts = usePanel((s) => s.accounts);
  const statuses = usePanel((s) => s.statuses);
  const known = usePanel((s) => s.statusLoaded);
  const list = useMemo(() => allMachines(accounts, statuses), [accounts, statuses]);
  const now = useNow();
  return (
    <Card>
      <CardTitle>持有的机器</CardTitle>
      <Note id="held-empty" hidden={list.length > 0}>{known ? '暂无' : '加载中…'}</Note>
      <div id="held-list" className="@container">
        {list.map((m) => <HeldItem key={machineKey(m.account, m.name)} m={m} now={now} />)}
      </div>
    </Card>
  );
}
