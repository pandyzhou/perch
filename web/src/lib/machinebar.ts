// What the machine bar of a plugin's page says (static/components.js: machineBar, the branch of a plugin without an interface of its own):
// the picker's entries, the state next to it, and the note under the title with the button that deploys. As functions of
// the machines (page.machines(): lib/page/machineList.ts) so that the words can be tested.
import type { MachineEntry, MachineInstanceView } from './page';

const PHASE: Readonly<Record<string, readonly [string, string]>> = { deploying: ['running', '部署中'], ready: ['ok', '运行中'], failed: ['err', '部署失败'] };

/** The deployment's percent, in the full-width brackets of the old page; '' without a figure. */
export const pctText = (i: Pick<MachineInstanceView, 'progress'>): string => (i.progress != null ? `（${Number(i.progress).toFixed(0)}%）` : '');

/** The plugin runs on this machine: ready, and its agent is connected. */
export const runs = (m: MachineEntry | null | undefined): boolean => !!(m && m.instance && m.instance.phase === 'ready' && m.instance.connected);

/** Its own interface can be opened: it runs, and says where. */
export const uiReady = (m: MachineEntry | null | undefined): boolean => runs(m) && !!(m && m.instance && m.instance.url);

/** [the colour of the state tag, its words] of a deployment; null without one. `title` is the plugin's or its interface's name. */
export function stateOf(i: MachineInstanceView | null, title: string): [string, string] | null {
  if (!i) return null;
  let [kind, label] = PHASE[i.phase] ?? ['', i.phase];
  if (i.phase === 'ready' && !i.connected) [kind, label] = ['err', '连接中断'];
  return [kind, `${title} ${label}`];
}

/** A machine as the picker names it: model, session, and the account when there are several. */
export const machineName = (m: Pick<MachineEntry, 'label' | 'session' | 'accountTag'>): string =>
  `${m.label} · ${m.session}${m.accountTag ? ` · ${m.accountTag}` : ''}`;

/** The entries of the picker: every held machine (so one without the plugin can be picked and deployed to), the machine picked even when it is gone. */
export function pickerOptions(ms: readonly MachineEntry[], key: string): Array<{ value: string; label: string }> {
  const mark = (m: MachineEntry): string => {
    const i = m.instance;
    return !i ? '未部署' : i.phase === 'deploying' ? '部署中' : i.phase === 'failed' ? '部署失败' : runs(m) ? '' : '连接中断';
  };
  const opts = ms.map((m) => {
    const tail = mark(m);
    return { value: m.key, label: `${machineName(m)}${tail ? ` · ${tail}` : ''}` };
  });
  const cur = ms.find((m) => m.key === key);
  if (key && !cur) opts.unshift({ value: key, label: `${key.split('/').pop()}（机器已释放）` });
  if (!opts.length) opts.push({ value: '', label: '没有持有的机器' });
  return opts;
}

export interface BarNote {
  text: string;
  /** The coral strip (the deployment failed). */
  error: boolean;
  /** The button of the note: what it says, and what it does (`fresh`: deploy here, else deploy again). */
  deploy: { label: string; key: string; again: boolean; fresh: boolean; disabled: boolean } | null;
  /** A select of the plugin's variants goes before the button. */
  variants: boolean;
  /** The bar of a deployment under way; `busy` has no figure. */
  meter: { busy: boolean; width: string } | null;
}

/**
 * The note under the machine bar. `all` is page.machines() (null while they are not known), `key` the machine picked, `blocker(key)`
 * why a deploy there is refused ('' when it is not), `hasVariants` whether the plugin has sizes to choose from, `rows` the bar of a
 * plugin with an interface of its own (the words say 上面 then, 右上角 otherwise).
 */
export function barNote(args: {
  all: readonly MachineEntry[] | null;
  key: string;
  name: string;
  deployHint: string;
  blocker: (key: string) => string;
  hasVariants: boolean;
  rows?: boolean;
}): BarNote {
  const { all, key, name } = args;
  const ms = all || [];
  const cur = ms.find((m) => m.key === key);
  const s = cur ? cur.instance : null;
  const out: BarNote = { text: '', error: !!s && s.phase === 'failed', deploy: null, variants: false, meter: null };
  if (!s) {
    if (all == null) {
      out.text = '';
    } else if (key && !cur) {
      out.text = `选中的机器 ${key.split('/').pop()} 已经释放了：请在${args.rows ? '上面' : '右上角'}换一台机器。`;
    } else if (!ms.length) {
      out.text = `没有持有的机器：先抢到机器，再来使用「${name}」。`;
    } else if (!key) {
      out.text = `选一台机器使用「${name}」。`;
    } else if (cur) {
      // the machine picked does not have the plugin: deploy it here, with a variant the user can change
      const why = args.blocker(key);
      out.text = `「${name}」还没有部署在 ${cur.session} 上${args.deployHint ? `（${args.deployHint}）` : ''}。${why ? `现在不能部署：${why}。` : ''}`;
      out.deploy = { label: `在这台上部署「${name}」`, key, again: false, fresh: true, disabled: !!why || cur.installing };
      out.variants = args.hasVariants;
    }
    return out;
  }
  const installing = !!(cur && cur.installing);
  if (s.phase === 'deploying') {
    out.text = `「${name}」正在部署：${s.step || ''}${pctText(s)}`;
    out.meter = { busy: s.progress == null, width: `${s.progress != null ? s.progress : 100}%` };
  } else if (s.phase === 'failed') {
    out.text = `「${name}」部署失败：${(s.error || '').split('\n').filter(Boolean).slice(-1)[0] || ''}`;
    out.deploy = { label: '重新部署', key, again: true, fresh: false, disabled: installing };
  } else if (!s.connected) {
    out.text = `「${name}」和面板的连接断开了，正在等它重新连上。`;
  } else if (s.settings_changed) {
    // the settings apply at the next deployment
    out.text = `「${name}」的设置改过了，重新部署后才用上（现在用的还是部署时的设置）。`;
    out.deploy = { label: '重新部署', key, again: true, fresh: false, disabled: installing };
  }
  return out;
}
