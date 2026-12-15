// The shapes of what the panel's API and event stream answer. Only what a page of this front end uses is
// here: each page that moves over adds its own (in this file, or as api/types/<page>.ts when it gets long).
// A field the old front end never reads is left out on purpose, so an unknown one cannot be relied on.
// The longer ones are in api/types/<page>.ts and are re-exported from here.
import type { LogEntry } from './types/config';
import type { ExecDoneEvent, ExecOutputEvent, ExecStartEvent } from './types/exec';

export type * from './types/config';
export type * from './types/credentials';
export type * from './types/exec';
export type * from './types/mcp';
export type * from './types/openai';

/** GET /api/me: who is logged in. */
export interface Me {
  user?: string;
}

/** GET /api/meta */
export interface Meta {
  gpu_models: string[];
  tpu_models: string[];
  /** What `colab --version` printed, e.g. "Version: 0.8.1". */
  cli_version?: string;
}

/** An account: only a Colab login. */
export interface Account {
  id: string;
  name: string;
  auth_mode: string;
  is_default: boolean;
}

/** A machine an account holds, as the status shows it. */
export interface HeldMachine {
  name: string;
  label: string;
  url: string;
  since: number;
  keepalive_active: boolean;
  [more: string]: unknown;
}

/** One account's grabbing status: GET /api/status, and the stream's `status` event. */
export interface AccountStatus {
  phase: 'idle' | 'grabbing' | 'holding' | string;
  /** More than 0 while the account grabs. */
  grabbing: number;
  machines: HeldMachine[];
  /** The grab that runs (or ran last): the round, the tries, what is tried now, the next round, when it began, the last error. */
  round?: number;
  attempts?: number;
  current_try?: string | null;
  next_attempt_at?: number | null;
  started_at?: number | null;
  last_error?: string | null;
  [more: string]: unknown;
}

export interface StatusView {
  accounts: Array<{ account: string; status: AccountStatus }>;
}

/** An account's compute units, as the last query found them. */
export interface AccountUsage {
  ok?: boolean;
  /** Compute units left. */
  balance?: number | null;
  /** Units used per hour. */
  rate?: number | null;
  /** Machines that run now. */
  active?: number | null;
  /** The account is not logged in. */
  auth_required?: boolean;
  error?: string | null;
  /** When it was queried (ms). */
  updated_at?: number;
  [more: string]: unknown;
}

/** GET /api/usage */
export interface UsageView {
  /** Minutes between automatic queries; 0 is off. */
  interval_mins: number;
  accounts: Array<{ account: string; usage: AccountUsage | null }>;
}

/** The panel-wide settings (the 设置 tab): GET /api/settings, the stream's hello, the `settings` event. */
export interface PanelSettings {
  auto_keep?: boolean;
  expand?: Record<string, unknown>;
  [more: string]: unknown;
}

/** A plugin as GET /api/plugins lists it. */
export interface Plugin {
  id: string;
  name?: string;
  enabled: boolean;
  /** "image", "chat", "speech" or something else. */
  kind?: string;
  /** The generated page's spec, when the plugin has one. */
  page?: { migrate?: string; [more: string]: unknown } | null;
  [more: string]: unknown;
}

/** GET /api/plugins */
export interface PluginsView {
  agent_version?: string;
  plugins: Plugin[];
  dismissed?: unknown;
  tokens?: unknown;
}

/** A held machine with its agent and the plugins deployed there: GET /api/plugins/machines. */
export interface PluginMachine {
  account: string;
  session: string;
  label: string;
  instances: Array<{ plugin: string; phase: string; connected: boolean; [more: string]: unknown }>;
  [more: string]: unknown;
}

/** The first event of every (re)connection of the stream. */
export interface HelloEvent {
  /** The version of the page assets the server runs (ASSET_VERSION). */
  version?: string;
  /** Changes when the server process restarts. */
  boot?: string;
  settings?: PanelSettings;
}

/** The events of GET /api/events (docs/architecture.md), by name, with the payload this front end knows. */
export interface StreamEvents {
  hello: HelloEvent;
  status: { account: string; status: AccountStatus };
  usage: { account: string; usage: AccountUsage };
  accounts: Account[];
  settings: PanelSettings;
  plugins: unknown;
  log: LogEntry;
  instance: unknown;
  agent: unknown;
  library: unknown;
  chat: unknown;
  openai: unknown;
  probe: unknown;
  probe_state: unknown;
  exec_start: ExecStartEvent;
  exec_output: ExecOutputEvent;
  exec_done: ExecDoneEvent;
}

export type StreamEventName = keyof StreamEvents;
