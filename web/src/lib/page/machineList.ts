// The machines as the machine bar shows them (page.machines()).
// Ported from static/pagegen.js: machineList, which read the globals `state.machines` and `state.accounts`; they are
// arguments here.
import type { Account, PluginMachine } from '../../api/types';
import { accountTag, machineKey } from '../machines';

/** This plugin's deployment on a machine, as the page reads it. */
export interface MachineInstanceView {
  phase: string;
  connected: boolean;
  step: string | null;
  progress: number | null;
  error: string | null;
  url: string | null;
  variant: string;
  variant_name: string;
  log: unknown;
  changed: boolean;
  settings_changed: boolean;
  /** The panel's nonce of the deployment, '' when it sends none. */
  nonce: unknown;
  started_at: unknown;
  ready_at: unknown;
  /** Identifies the deployment (the runner's caps cache): the nonce, else `started_at:ready_at`. */
  deploy: unknown;
}

export interface MachineEntry {
  key: string;
  session: string;
  label: string;
  accountTag: string;
  installing: boolean;
  /** null: the plugin is not deployed there. */
  instance: MachineInstanceView | null;
}

/**
 * Every held machine with this plugin's instance, or null while the machines are not known. `deploy` identifies the
 * deployment (the runner's caps cache): the panel's nonce when it sends one, else when the deployment became ready.
 * `accounts` is what accountTag reads (the machine's account name when there is more than one).
 */
export function machineList(
  pluginId: string,
  machines: readonly PluginMachine[] | null | undefined,
  accounts: readonly Account[] | null,
): MachineEntry[] | null {
  if (!machines) return null;
  return machines.map((m) => {
    const i = (m.instances || []).find((x) => x.plugin === pluginId) || null;
    return {
      key: machineKey(m.account, m.session),
      session: m.session,
      label: m.label,
      accountTag: accountTag(accounts, m.account),
      installing: !!(m.agent && m.agent.installing),
      instance: i && {
        phase: i.phase,
        connected: !!i.connected,
        step: i.step,
        progress: i.progress,
        error: i.error,
        url: i.url,
        variant: i.variant,
        variant_name: i.variant_name,
        log: i.log,
        changed: !!i.changed,
        settings_changed: !!i.settings_changed,
        nonce: i.nonce || '',
        started_at: i.started_at || 0,
        ready_at: i.ready_at || 0,
        deploy: i.nonce || `${i.started_at || 0}:${i.ready_at || 0}`,
      },
    };
  });
}
