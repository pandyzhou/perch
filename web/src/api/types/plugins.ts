// The 创作 › 插件 page: the installed plugins, the held machines with their agents and deployments, the download
// tokens, the monitoring probe's live GPU memory (GET /api/plugins, /api/plugins/machines, /api/tokens,
// /api/accounts/<id>/probe, and the instance, agent, probe and probe_state events).
// Fields the old front end never reads are left out. The ones marked "(not sure)" were taken from the mock of the panel
// (e2e/mock/mock.js) and the old code, not from src/plugins.rs.

/** A problem in a plugin's files: where, and what the panel says about it. */
export interface PluginProblem {
  file: string;
  line: number;
  column: number;
  /** The place in the document ("variants[1].id"); may be empty. */
  path?: string;
  message: string;
}

/** A variant of a plugin (a size of the model): its memory need decides which one a machine takes. */
export interface PluginVariant {
  id: string;
  name: string;
  vram_gb?: number;
  /** When the panel picks it by itself (not read by this page). */
  when?: unknown;
}

/** A setting a plugin declares (`settings:` in plugin.yaml). */
export interface SettingSchema {
  id: string;
  /** text, textarea, number, bool, select, secret, models. */
  type: string;
  label: string;
  help?: string;
  required?: boolean;
  /** "live" is taken at once, "deploy" at the next deployment. */
  applies?: string;
  default?: unknown;
  /** number: the range and the step of the field (null or absent: none; no step means any). */
  min?: number | null;
  max?: number | null;
  step?: number | null;
  /** text: a regular expression the value must match, and what to say when it does not (not sure: the mock sends them only when set). */
  pattern?: string | null;
  pattern_message?: string | null;
  /** select: the entries; a missing `label` shows the value. */
  options?: SettingOption[] | null;
  /** models: the folders a model may be put in (the choice beside the link; no choice means 自动). */
  folders?: Array<{ id: string; path?: string }> | null;
  [more: string]: unknown;
}

/** An extra model of a `models` setting (the plugin's `settings[id]` is a list of these). */
export interface ExtraModel {
  id: string;
  url: string;
  folder: string;
  filename: string;
  name?: string;
  /** Bytes; absent or 0 when unknown. */
  size?: number;
  base_model?: string;
  /** The model's page, else its download link is what the name links to. */
  page?: string;
  trained_words?: string[];
}

/** An entry of a select setting. */
export interface SettingOption {
  value: string | number | boolean;
  label?: string;
}

/** A secret setting's value as the panel shows it: never the text, only whether there is one. */
export interface SecretValue {
  set: boolean;
}

/** A plugin as GET /api/plugins lists it. */
export interface Plugin {
  id: string;
  name: string;
  /** Empty for a plugin whose files do not parse. */
  version: string;
  /** "image", "chat", "speech", "other". */
  kind: string;
  description: string;
  author: string;
  enabled: boolean;
  /** Set for a built-in plugin: the version of the copy the panel carries. */
  builtin: { version: string } | null;
  /** "required", "optional" or "none". */
  gpu: string;
  vram_gb: number;
  variants: PluginVariant[];
  settings_schema: SettingSchema[];
  /** Setting id -> its value (a secret as { set }, a missing one null). */
  settings: Record<string, unknown>;
  /** The download tokens the plugin may use ("huggingface", "civitai"). */
  tokens: string[];
  web_ui: { title: string; [more: string]: unknown } | null;
  /** The generated page's spec, when the plugin has one. */
  page: { migrate?: string; legacy?: unknown; runner?: string; [more: string]: unknown } | null;
  /** The OpenAI interface the plugin serves, if any. */
  api: { kind?: string; model_setting?: string | null; [more: string]: unknown } | null;
  /** A plugin that is only a place holder says why it cannot be deployed. (not sure: null or absent when it is none) */
  placeholder?: string | null;
  problems: PluginProblem[];
  [more: string]: unknown;
}

/** A built-in plugin the user deleted: it can be installed again. */
export interface DismissedBuiltin {
  id: string;
  name: string;
  version: string;
}

/** GET /api/tokens, and what PUT answers: for each token whether it is set. */
export type TokensView = Record<string, boolean>;

/** GET /api/plugins */
export interface PluginsView {
  agent_version?: string;
  plugins: Plugin[];
  dismissed?: DismissedBuiltin[];
  tokens?: TokensView;
}

/** A machine's agent (the Python program the panel runs there). */
export interface AgentView {
  connected: boolean;
  installing: boolean;
  version: string | null;
  outdated: boolean;
}

/** One plugin deployed on a machine. */
export interface Instance {
  plugin: string;
  name: string;
  /** The variant's id, "" for a plugin without variants. */
  variant: string;
  variant_name: string;
  vram_gb: number;
  /** "deploying", "ready" or "failed". */
  phase: string;
  step: string | null;
  /** 0 to 100, null while the step has no figure. */
  progress: number | null;
  error: string | null;
  started_at: number | null;
  ready_at: number | null;
  /** The agent of the machine is connected (a ready one whose agent is away says 连接中断). */
  connected: boolean;
  /** The plugin's files changed since it was deployed. */
  changed: boolean;
  settings_changed: boolean;
  /** Where the plugin's interface is, when it has one (one URL per machine for shared ComfyUI). */
  url: string | null;
  /** Only for a shared ComfyUI deployment: relative to the user's workflows/ folder. */
  comfy_workflow?: string;
  [more: string]: unknown;
}

/** A held machine with its agent and the plugins deployed there: GET /api/plugins/machines. */
export interface PluginMachine {
  account: string;
  session: string;
  label: string;
  /** The machine's GPU memory in GB; null when unknown. */
  vram_gb: number | null;
  /** Where that figure comes from: "probe" (measured) or a table by model; null with no figure. */
  vram_source: string | null;
  agent: AgentView;
  instances: Instance[];
  /** Plugin id -> the variant the panel would pick on this machine (null: none). */
  auto_variants: Record<string, string | null>;
}

/** GET /api/plugins/log */
export interface InstanceLog {
  /** [time in ms, line] kept by the panel. */
  panel: Array<[number, string]>;
  /** The machine's own log files; null while the agent is not connected. */
  machine: { setup?: string; service?: string; background?: string; [more: string]: unknown } | null;
}

/** The answer of POST /api/plugins/install (200). */
export interface InstallResult {
  ok?: boolean;
  id?: string;
  name?: string;
  version?: string;
  replaced?: boolean;
}

/** The answer of the install when the plugin is installed already (409) or refused (400). */
export interface InstallRefusal {
  error?: string;
  id?: string;
  installed_version?: string;
  new_version?: string;
  problems?: PluginProblem[];
}

/** One GPU of a probe sample (memory in MiB). */
export interface ProbeGpu {
  index?: number;
  name?: string;
  /** percent */
  util?: number | null;
  mem_used?: number | null;
  mem_total?: number | null;
  /** °C */
  temp?: number | null;
  /** W */
  power?: number | null;
  [more: string]: unknown;
}

/** One reading of the monitoring probe on a machine. */
export interface ProbeSample {
  ts?: number;
  session?: string;
  /** percent */
  cpu?: number | null;
  cores?: number | null;
  load1?: number | null;
  /** bytes */
  mem_used?: number | null;
  mem_total?: number | null;
  disk_used?: number | null;
  disk_total?: number | null;
  gpus?: ProbeGpu[];
  [more: string]: unknown;
}

/** A machine the probe knows. */
export interface ProbeMachine {
  session: string;
  external?: boolean;
  installed?: boolean;
  installing?: boolean;
  error?: string | null;
  installed_at?: number | null;
  samples?: ProbeSample[];
  [more: string]: unknown;
}

/** GET /api/accounts/<id>/probe: the probe's machines of one account. */
export interface ProbeView {
  held?: string[];
  interval_secs?: number;
  /** An external machine leaves the monitoring after this long without a report. */
  external_forget_secs?: number;
  machines: ProbeMachine[];
  [more: string]: unknown;
}

/** GET /api/probe/settings: what the probe does on a new machine and where it reports to. */
export interface ProbeSettings {
  auto_install: boolean;
  interval_secs: number;
  public_url?: string | null;
}

/** The `instance` event: one deployment changed (`state` null: it went away). */
export interface InstanceEvent {
  account: string;
  session: string;
  plugin: string;
  state: Instance | null;
}

/** The `agent` event: a machine's agent changed (`agent` null: the machine was forgotten). */
export interface AgentEvent {
  account: string;
  session: string;
  agent: AgentView | null;
}

/** The `probe` event: a new sample of one machine. */
export interface ProbeEvent {
  account: string;
  session?: string;
  sample: ProbeSample;
}

/** The `probe_state` event: an account's probe view. */
export interface ProbeStateEvent {
  account: string;
  state: ProbeView;
}

/** A file of a plugin as GET /api/plugins/<id>/files lists it: `text` says whether the panel can edit it (a text file of at most 2 MB). */
export interface PluginFile {
  path: string;
  size: number;
  text: boolean;
}

/** What a refused PUT of a plugin's file answers (400): the sentence, and where in the files it is wrong (a plugin.yaml the panel could not read). */
export interface FileRefusal {
  error?: string;
  problems?: PluginProblem[];
}

/** A place in a plugin's files the editor opens at (a build.js error): the file, the line and the column, from 1. */
export interface EditorAt {
  file: string;
  line: number;
  column: number;
}
