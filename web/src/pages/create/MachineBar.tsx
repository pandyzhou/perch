import { useState } from 'react';
import type { MachineEntry } from '../../lib/page';
import { useBusy } from '../../lib/busy';
import { cx } from '../../lib/cx';
import { barNote, pickerOptions, stateOf, uiReady } from '../../lib/machinebar';
import { fmtNum } from '../../lib/format';
import { usePanel } from '../../store/panel';
import { Button, Callout, Dropdown, InlineSelect, Meter, StateTag } from '../../ui';

/** What the machine bar asks of a plugin's page (the page object of static/pagegen.js, the members components.js: machineBar reads). */
export interface MachineBarPage {
  plugin: string;
  /** The page's definition: only `deploy_hint` is read. */
  spec: { deploy_hint?: unknown };
  pluginName(): string;
  /** The title of the plugin's own interface; empty for a plugin without one (the only kind this bar draws). */
  webUiTitle(): string;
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
 * The machine bar of a plugin's page without an interface of its own (static/components.js: machineBar, its one-picker branch): in the
 * card's head a picker of the held machines with the state of the plugin on the one picked, and, as a note under the head
 * (`<MachineNote/>`), what the machine needs: nothing, a deployment under way, a failure, or a button to deploy it. The branch of a plugin
 * with an interface of its own (a row per machine, the hint about that interface) is not moved over: nothing here draws it.
 *
 * `machineKey` is the machine picked (the bar draws again when it changes, as it does when the panel's machines or plugins do).
 * `fit` makes the bar one line on a phone: the picker shrinks, the state is cut (the chat page's card).
 */
export function MachineBar({ page, machineKey, fit }: { page: MachineBarPage; machineKey: string; fit?: boolean }) {
  usePanel((s) => s.machines);
  usePanel((s) => s.plugins);
  usePanel((s) => s.accounts);
  const ms = page.machines() || [];
  const key = machineKey;
  const cur = ms.find((m) => m.key === key) || null;
  const ui = page.webUiTitle();
  const name = page.pluginName();
  const st = stateOf(cur ? cur.instance : null, ui || name);
  const opts = pickerOptions(ms, key);
  return (
    <div data-part="machine-bar" className={cx('flex items-center gap-3.5 flex-wrap mt-0 [&_label]:mb-0', fit && 'max-[759px]:gap-2 max-[759px]:flex-nowrap max-[759px]:w-full')}>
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
      <span data-part="queue" className="text-muted font-bold text-[12px]" />
      <StateTag
        data-part="state"
        kind={st ? ((st[0] || undefined) as 'ok' | 'running' | 'err' | undefined) : undefined}
        className={fit ? 'max-[759px]:flex-none max-[759px]:max-w-[40%] max-[759px]:overflow-hidden max-[759px]:text-ellipsis max-[759px]:whitespace-nowrap' : undefined}
      >
        {st ? st[1] : '-'}
      </StateTag>
      <OpenButton hidden={!uiReady(cur)} text={ui ? `打开 ${ui}` : '打开界面'} url={cur && cur.instance ? cur.instance.url : null} />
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
 * The note under the card's head: what the machine picked needs. Nothing to say draws nothing (`hidden`, as the old strip was).
 * A deployment under way has its bar, a failure turns the strip coral, and where a deploy helps there is a button (with the
 * variant to deploy it with, when the plugin has several).
 */
export function MachineNote({ page, machineKey, className }: { page: MachineBarPage; machineKey: string; className?: string }) {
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
  });
  // the variant a deploy from here uses: the machine's automatic one, until the user changes it
  const variant = pick.key === key && vs.some((v) => v.id === pick.variant) ? pick.variant : page.autoVariant(key) || vs[0]?.id || '';
  const d = note.deploy;
  return (
    <Callout data-part="machine-note" hidden={!note.text} error={note.error} className={className}>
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
