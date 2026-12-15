// The dialogs of the 插件 page that other pages open too (the deploy dialog from a notice after a grab, from the 状态 page's
// 部署插件): a call opens one and returns a promise of the end. <PluginDialogHost/> (pages/create/plugins) draws them,
// mounted once in App. They are the old plugDeployDialog, plugRedeploy and plugLogDialog (static/plugins.js).
import { create } from 'zustand';
import type { RawAnswer } from '../api/client';
import type { EditorAt, Plugin, PluginFile, PluginMachine } from '../api/types';
import { enabledPlugins, instanceOf, machineOf, pluginById, redeployVariant } from '../lib/plugins';
import { loadMachines, machineCurrent } from './plugins';
import { usePanel } from './panel';

export interface DeployDialogSpec {
  kind: 'deploy';
  id: number;
  account: string;
  session: string;
  preselect: string | undefined;
  /** The machine as the page had it when the dialog opened (its memory and the variants it picks). */
  machine: PluginMachine;
  /** The enabled plugins that are not on the machine yet. */
  candidates: Plugin[];
  /** Whether any plugin is enabled at all (the words of an empty list differ). */
  anyEnabled: boolean;
  resolve: () => void;
}

export interface RedeployDialogSpec {
  kind: 'redeploy';
  id: number;
  account: string;
  session: string;
  plugin: Plugin;
  changed: boolean;
  /** The variant the dialog starts on ('' without variants). */
  variant: string;
  resolve: (answer: { variant: string | undefined } | null) => void;
}

export interface LogDialogSpec {
  kind: 'log';
  id: number;
  account: string;
  session: string;
  plugin: string;
  /** The name shown in the title (the deployment's, else the plugin's id). */
  name: string;
}

/** A plugin's settings: the plugin as the page had it when the dialog opened (the dialog starts from its values). */
export interface SettingsDialogSpec {
  kind: 'settings';
  id: number;
  plugin: Plugin;
}

/**
 * The editor of a plugin's files: the plugin as it was, the list of its files, and the request for plugin.yaml (asked for with the
 * list: the file shown first). `settle` says the first file is open (or why not): what `openPluginEditor` waits for.
 */
export interface EditorDialogSpec {
  kind: 'editor';
  id: number;
  plugin: Plugin;
  files: PluginFile[];
  yaml: Promise<RawAnswer>;
  at: EditorAt | undefined;
  settle: (error?: unknown) => void;
}

export type PluginDialogSpec = DeployDialogSpec | RedeployDialogSpec | LogDialogSpec | SettingsDialogSpec | EditorDialogSpec;

export const usePluginDialogs = create<{ list: PluginDialogSpec[] }>()(() => ({ list: [] }));

let seq = 0;

function add(spec: PluginDialogSpec): void {
  usePluginDialogs.setState((s) => ({ list: [...s.list, spec] }));
}

/** Close a dialog (it asked for it itself). */
export function closePluginDialog(id: number): void {
  usePluginDialogs.setState((s) => ({ list: s.list.filter((d) => d.id !== id) }));
}

/**
 * Deploy the plugins chosen in a dialog on a machine, each on its own. `preselect` is the plugin ticked at first. Resolves when the
 * dialog is closed; rejects when the machine is not on the panel (any more).
 */
export async function openDeployDialog(account: string, session: string, preselect?: string): Promise<void> {
  // the machine's memory and the variants it would pick, as they are now: what the page has, unless something can have changed them
  if (!machineCurrent(account, session)) await loadMachines({ again: true }).catch(() => undefined);
  const s = usePanel.getState();
  const machine = machineOf(s.machines, account, session);
  if (!machine) throw new Error(`${session} 已经不在面板上了`);
  const enabled = enabledPlugins(s.plugins?.plugins);
  const here = new Set(machine.instances.map((i) => i.plugin));
  const candidates = enabled.filter((p) => !here.has(p.id));
  await new Promise<void>((resolve) => {
    seq += 1;
    add({ kind: 'deploy', id: seq, account, session, preselect, machine, candidates, anyEnabled: enabled.length > 0, resolve });
  });
}

/** Ask which variant to deploy a plugin on its machine again with; null when the user says no. Rejects for a plugin that is gone. */
export function askRedeploy(account: string, session: string, plugin: string): Promise<{ variant: string | undefined } | null> {
  const s = usePanel.getState();
  const p = pluginById(s.plugins?.plugins, plugin);
  if (!p) return Promise.reject(new Error('这个插件已经不在面板上了：只能停止它'));
  const m = machineOf(s.machines, account, session);
  const inst = instanceOf(m, plugin);
  return new Promise((resolve) => {
    seq += 1;
    add({ kind: 'redeploy', id: seq, account, session, plugin: p, changed: !!inst?.changed, variant: redeployVariant(p, inst, m), resolve });
  });
}

/** A deployment's log: what the panel kept, and the machine's own logs of it. */
export function openLogDialog(account: string, session: string, plugin: string): void {
  const s = usePanel.getState();
  const inst = instanceOf(machineOf(s.machines, account, session), plugin);
  seq += 1;
  add({ kind: 'log', id: seq, account, session, plugin, name: inst ? inst.name : plugin });
}

/** Open the editor of a plugin's files (the dialog itself is in pages/create/plugins/EditorDialog.tsx): the one that is open is closed without asking. Resolves when the first file is open, rejects when it could not be read. */
export function openEditorDialog(plugin: Plugin, files: PluginFile[], yaml: Promise<RawAnswer>, at: EditorAt | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    seq += 1;
    add({ kind: 'editor', id: seq, plugin, files, yaml, at, settle: (error) => { if (error === undefined) resolve(); else reject(error); } });
  });
}

/** Close the editor that is open, if any (a new one is opening: the old `ED.close(true)`). */
export function closeEditorDialogs(): void {
  usePluginDialogs.setState((s) => ({ list: s.list.filter((d) => d.kind !== 'editor') }));
}

/** A plugin's settings dialog (the old plugSettingsDialog); nothing happens for a plugin that is not on the panel. */
export function openSettingsDialog(id: string): void {
  const p = pluginById(usePanel.getState().plugins?.plugins, id);
  if (!p) return;
  seq += 1;
  add({ kind: 'settings', id: seq, plugin: p });
}
