import { useState } from 'react';
import type { MachineEntry } from '../../lib/page';
import { useBusy } from '../../lib/busy';
import { cx } from '../../lib/cx';
import { barNote, legendText, openText, pickerOptions, queueText, rowsView, runs, stateOf, tipShown, tipTarget, uiReady } from '../../lib/machinebar';
import { fmtNum } from '../../lib/format';
import { usePanel } from '../../store/panel';
import { Button, Callout, Dropdown, InlineSelect, Meter, Radio, StateTag } from '../../ui';

/** What the machine bar asks of a plugin's page (the page object of static/pagegen.js, the members components.js: machineBar reads). */
export interface MachineBarPage {
  plugin: string;
  /** The page's definition: `deploy_hint` and `web_ui_hint` are read. */
  spec: { deploy_hint?: unknown; web_ui_hint?: unknown };
  pluginName(): string;
  /** The title of the plugin's own interface; empty for a plugin without one (it gets one picker, else every machine is a row). */
  webUiTitle(): string;
  /** The queue count of the plugin's own interface on the machine picked (a page that has none leaves this out). */
  queue?(): number | null;
  /** Every held machine with this plugin's deployment; null while they are not known. */
  machines(): MachineEntry[] | null;
  /** The machine picked ('' when none). */
  machineKey(): string;
  selectMachine(key: string): void;
  /** The deployment dialog of a machine, or (`again`) the question for deploying it anew. */
  deploy(key: string, again: boolean): Promise<void>;
  /** Deploy at once, with the variant picked. */
  deployOn(key: string, variant: string): Promise<void>;
  variants(): Array<{ id: string; name: string; vram_gb: number }>;
  /** The variant the panel would pick on that machine ('' when none). */
  autoVariant(key: string): string;
  /** Why a deploy on that machine is refused ('' when it is not). */
  blocker(key: string): string;
}

/**
 * The machine bar of a plugin's page (static/components.js: machineBar). A plugin without an interface of its own gets one picker in the
 * card's head with the state of the plugin on the machine picked (`PickerBar`); one with an interface of its own (`page.webUiTitle()` is not
 * empty: ComfyUI) gets every held machine as a row, with the page's hint about that interface above them (`RowsBar`). Either way, what the
 * machine needs goes into a note under the head (`<MachineNote/>`): nothing, a deployment under way, a failure, or a button to deploy it.
 *
 * `machineKey` is the machine picked (the bar draws again when it changes, as it does when the panel's machines or plugins do), `rev` the page's
 * counter that says it changed something the bar shows (the queue count, a deployment started from the page).
 * `fit` makes the picker one line on a phone: it shrinks, the state is cut (the chat page's card); the rows ignore it.
 */
export function MachineBar({ page, machineKey, fit, rev }: { page: MachineBarPage; machineKey: string; fit?: boolean | undefined; rev?: number | undefined }) {
  usePanel((s) => s.machines);
  usePanel((s) => s.plugins);
  usePanel((s) => s.accounts);
  return page.webUiTitle()
    ? <RowsBar page={page} machineKey={machineKey} rev={rev} />
    : <PickerBar page={page} machineKey={machineKey} fit={fit} rev={rev} />;
}

function PickerBar({ page, machineKey, fit, rev }: { page: MachineBarPage; machineKey: string; fit?: boolean | undefined; rev?: number | undefined }) {
  const ms = page.machines() || [];
  const key = machineKey;
  const cur = ms.find((m) => m.key === key) || null;
  const ui = page.webUiTitle();
  const name = page.pluginName();
  const st = stateOf(cur ? cur.instance : null, ui || name);
  const opts = pickerOptions(ms, key);
  return (
    <div data-part="machine-bar" data-rev={rev} className={cx('flex items-center gap-3.5 flex-wrap mt-0 [&_label]:mb-0', fit && 'max-[759px]:gap-2 max-[759px]:flex-nowrap max-[759px]:w-full')}>
      <label
        data-part="inline-select"
        className={cx(
          'gen-machine inline-flex items-center gap-2 m-0 text-[12px] tracking-[.04em] normal-case text-ink',
          fit && 'max-[759px]:flex-1 max-[759px]:min-w-0 max-[759px]:flex max-[759px]:whitespace-nowrap',
        )}
      >
        机器
        <span
          data-part="machine"
          className={cx(
            'block w-[300px] max-w-full max-[640px]:w-[220px] tracking-normal [&_[data-part=select-btn]]:px-2.5 [&_[data-part=select-btn]]:py-1',
            fit && 'max-[759px]:w-full',
          )}
        >
          <Dropdown options={opts} value={key || ''} onChange={(v) => { if (v) page.selectMachine(v); }} aria-label="机器" />
        </span>
      </label>
      <span data-part="queue" className="text-muted font-bold text-[12px]">{queueText(runs(cur), page.queue ? page.queue() : null)}</span>
      <StateTag
        data-part="state"
        kind={st ? ((st[0] || undefined) as 'ok' | 'running' | 'err' | undefined) : undefined}
        className={fit ? 'max-[759px]:flex-none max-[759px]:max-w-[40%] max-[759px]:overflow-hidden max-[759px]:text-ellipsis max-[759px]:whitespace-nowrap' : undefined}
      >
        {st ? st[1] : '-'}
      </StateTag>
      <OpenButton hidden={!uiReady(cur)} text={openText(ui)} url={cur && cur.instance ? cur.instance.url : null} />
    </div>
  );
}

/** Opens the plugin's own interface of a machine in a new tab, when that machine runs it and says where. */
function openUi(page: MachineBarPage, key: string): void {
  const m = (page.machines() || []).find((x) => x.key === key);
  if (m && m.instance && uiReady(m) && m.instance.url) window.open(m.instance.url, '_blank', 'noopener');
}

const seenKey = (plugin: string): string => `cg-webui-hint:${plugin}`;
function readSeen(plugin: string): boolean {
  try { return localStorage.getItem(seenKey(plugin)) === '1'; } catch { return false; }
}

/** Every held machine a row (a plugin with an interface of its own): the hint once, the line about picking, a radio button per machine. */
function RowsBar({ page, machineKey, rev }: { page: MachineBarPage; machineKey: string; rev?: number | undefined }) {
  const [seen, setSeen] = useState(() => readSeen(page.plugin));
  const ms = page.machines() || [];
  const key = machineKey;
  const ui = page.webUiTitle();
  const rows = rowsView(ms, key, ui, page.pluginName(), page.queue ? page.queue() : null);
  const hint = typeof page.spec.web_ui_hint === 'string' ? page.spec.web_ui_hint : '';
  const done = (): void => {
    setSeen(true);
    try { localStorage.setItem(seenKey(page.plugin), '1'); } catch { /* for this visit only */ }
  };
  return (
    <div data-part="machine-bar" data-mode="rows" data-rev={rev} className="flex-[1_1_100%] min-w-0 grid gap-2.5">
      <div
        data-part="webui-tip"
        role="note"
        hidden={!tipShown(seen, hint, ms)}
        className="flex items-center justify-between gap-x-4 gap-y-2.5 flex-wrap px-3.5 py-2.5 bg-blue text-on-accent border-3 border-ink shadow-hard-sm"
      >
        <p data-part="tip-text" className="flex-[1_1_320px] m-0">{hint}</p>
        <div className="flex gap-2.5 flex-none">
          <Button
            small
            variant="primary"
            data-act="tip-open"
            onClick={() => {
              const k = tipTarget(page.machines() || [], key);
              if (k) openUi(page, k);
              done();
            }}
          >
            {openText(ui)}
          </Button>
          <Button small ghost data-act="tip-ok" onClick={done}>知道了</Button>
        </div>
      </div>
      <p data-part="machines-legend" hidden={rows.length < 2} className="m-0 text-muted font-bold text-[12px]">{legendText(ui)}</p>
      <div data-part="machines" role="radiogroup" aria-label="机器" hidden={!rows.length} className="grid gap-2">
        {rows.map((r) => (
          <div
            key={r.key}
            data-part="machine-row"
            data-key={r.key}
            data-on={r.on ? 'true' : undefined}
            data-gone={r.gone ? 'true' : undefined}
            className={cx(
              'flex items-center flex-wrap gap-x-3 gap-y-2 px-3 py-2 border-3 border-ink',
              r.on ? 'bg-card shadow-hard-sm' : 'bg-paper',
            )}
          >
            <label className="flex items-center flex-[1_1_280px] min-w-0 m-0 text-[14px] tracking-normal normal-case cursor-pointer">
              <Radio name={`gen-machine-${page.plugin}`} value={r.key} checked={r.on} onChange={(e) => { if (e.target.checked) page.selectMachine(r.key); }} className="mt-0" />
              <span data-part="machine-name" className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span>
            </label>
            <span data-cell="queue" data-part={r.on ? 'queue' : undefined} className="text-muted font-bold text-[12px] empty:hidden">{r.queue}</span>
            <StateTag data-cell="state" data-part={r.on ? 'state' : 'mon-state'} kind={(r.kind || undefined) as 'ok' | 'running' | 'err' | undefined} className="flex-none">
              {r.state}
            </StateTag>
            <Button small ghost data-cell="open" data-part={r.on ? 'open' : undefined} hidden={!r.canOpen} className="flex-none" onClick={() => openUi(page, r.key)}>
              {r.open}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 打开界面: the plugin's own interface of the machine picked, in a new tab (only shown when the machine runs it and says where). */
function OpenButton({ hidden, text, url }: { hidden: boolean; text: string; url: string | null }) {
  return (
    <Button
      small
      ghost
      data-part="open"
      hidden={hidden}
      onClick={() => { if (url) window.open(url, '_blank', 'noopener'); }}
    >
      {text}
    </Button>
  );
}

/**
 * The note under the card's head (the same under the picker and under the rows): what the machine picked needs. Nothing to say draws nothing (`hidden`, as the old strip was).
 * A deployment under way has its bar, a failure turns the strip coral, and where a deploy helps there is a button (with the
 * variant to deploy it with, when the plugin has several).
 */
export function MachineNote({ page, machineKey, className, rev }: { page: MachineBarPage; machineKey: string; className?: string; rev?: number | undefined }) {
  usePanel((s) => s.machines);
  usePanel((s) => s.plugins);
  usePanel((s) => s.accounts);
  const { busy, run } = useBusy();
  const [pick, setPick] = useState<{ key: string; variant: string }>({ key: '', variant: '' });
  const key = machineKey;
  const vs = page.variants();
  const note = barNote({
    all: page.machines(),
    key,
    name: page.pluginName(),
    deployHint: typeof page.spec.deploy_hint === 'string' ? page.spec.deploy_hint : '',
    blocker: (k) => page.blocker(k),
    hasVariants: vs.length > 0,
    rows: !!page.webUiTitle(),
  });
  // the variant a deploy from here uses: the machine's automatic one, until the user changes it
  const variant = pick.key === key && vs.some((v) => v.id === pick.variant) ? pick.variant : page.autoVariant(key) || vs[0]?.id || '';
  const d = note.deploy;
  return (
    <Callout data-part="machine-note" data-rev={rev} hidden={!note.text} error={note.error} className={className}>
      <span>{note.text}</span>
      {d && note.variants && vs.length > 0 && (
        <InlineSelect text="规格" width="w-[190px] max-w-full max-[640px]:w-[170px]">
          <Dropdown
            options={vs.map((v) => ({ value: v.id, label: `${v.name}（${fmtNum(v.vram_gb, 1)} GB）` }))}
            value={variant}
            onChange={(v) => { setPick({ key, variant: v }); }}
            aria-label="规格"
          />
        </InlineSelect>
      )}
      <Button
        small
        hidden={!d}
        disabled={busy || !!(d && d.disabled)}
        data-part="deploy"
        onClick={() => {
          if (!d) return;
          void run(async () => {
            if (d.fresh) await page.deployOn(d.key, note.variants && vs.length ? variant : '');
            else await page.deploy(d.key, d.again);
          });
        }}
      >
        {d ? d.label : ''}
      </Button>
      {note.meter && <Meter width={note.meter.width} busy={note.meter.busy} className="flex-[1_1_100%] !h-2.5" />}
    </Callout>
  );
}
