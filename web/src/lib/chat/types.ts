// The shapes of the chat engine's API (`/api/chat/...`, docs/architecture.md), as the mock panel (e2e/mock/mock.js),
// the document and static/chat.js use them. The old runner (static/runners.js) never checked what the panel
// answered; these types say what a page may rely on. A field that the sources do not settle is optional (`?`).

/** One picture of a user message: `file` is a name under /api/chat/files/. */
export interface ChatImage {
  file: string;
  name: string;
  /** The 素材库 path it came from, or null (an upload straight into the chat). */
  lib: string | null;
  w: number;
  h: number;
  size: number;
}

export type VariantStatus = 'streaming' | 'done' | 'stopped' | 'error' | 'interrupted';

/** One version of an answer (regenerating adds one). */
export interface ChatVariant {
  content: string;
  reasoning: string;
  status: VariantStatus;
  /** The running generation's id, null once it ended. */
  gen: string | null;
  plugin: string;
  model: string;
  machine: string;
  started: number;
  ended: number | null;
  first_token_ms: number | null;
  reasoning_ms: number | null;
  finish: string | null;
  usage: { prompt_tokens: number; completion_tokens: number } | null;
  speed: { prompt: number; predicted: number } | null;
  options: Record<string, unknown>;
  /** What was asked of the model's thinking: on / off, or a level. */
  thinking: boolean | string;
  error: string | null;
}

export interface UserMessage {
  id: string;
  role: 'user';
  at: number;
  text: string;
  images: ChatImage[];
  /** When it was edited, else null. */
  edited: number | null;
}

export interface AssistantMessage {
  id: string;
  role: 'assistant';
  at: number;
  /** The index of the shown variant. */
  active: number;
  variants: ChatVariant[];
}

export type ChatMessage = UserMessage | AssistantMessage;

/** A row of the conversation list; also what PATCH of a conversation answers and what `start` carries. */
export interface ConversationSummary {
  id: string;
  title: string;
  created: number;
  updated: number;
  plugin: string;
  /** The model of the last answer, null before there is one. */
  model: string | null;
  count: number;
  preview: string;
  /** The running generation's id, null when none runs. */
  gen: string | null;
}

export interface Conversation {
  v: number;
  id: string;
  title: string;
  created: number;
  updated: number;
  plugin: string;
  system: string;
  params: Record<string, unknown>;
  thinking: boolean | string;
  messages: ChatMessage[];
}

/** GET /conversations. */
export interface ConversationList {
  total: number;
  items: ConversationSummary[];
}

export interface ListQuery {
  q?: string;
  offset?: number;
  limit?: number;
}

/** GET /caps (docs/architecture.md: the model's abilities on one machine). */
export interface ChatCaps {
  ok: boolean;
  model: string;
  n_ctx: number;
  /** null: the model server does not say. */
  vision: boolean | null;
  thinking: 'none' | 'levels' | 'switch';
  levels: string[];
  plugin: string;
  machine: string;
}

export interface ChatPreset {
  id: string;
  name: string;
  system: string;
  created: number;
}

/** What PATCH of a conversation takes. */
export interface ConversationPatch {
  title?: string;
  system?: string;
  params?: Record<string, unknown>;
  thinking?: boolean | string;
}

export interface PresetPatch {
  name?: string;
  system?: string;
}

/**
 * The body of send, regenerate and edit. `plugin` and `machine` are added by the runner unless named here.
 * Which fields each route reads is the engine's business (docs/architecture.md); unknown ones travel on.
 */
export interface ChatRequestBody {
  plugin?: string | undefined;
  machine?: string | undefined;
  conversation?: string | null;
  /** regenerate: the answer; edit: the user message. */
  message?: string;
  text?: string;
  images?: unknown[];
  options?: Record<string, unknown>;
  thinking?: boolean | string;
  system?: string;
  params?: Record<string, unknown>;
  [extra: string]: unknown;
}

// ---------- the SSE events of an answer ----------

export interface StartEvent {
  conversation: ConversationSummary;
  /** null for a regenerate. */
  user: UserMessage | null;
  message: AssistantMessage;
  /** The index of the variant being written. */
  variant: number;
  gen: string;
}

/** The first event of a follow: what the gen has so far. */
export interface SyncEvent {
  gen: string;
  content: string;
  reasoning: string;
}

/** A piece of the answer: `c` content, `r` reasoning (one of them). */
export interface DeltaEvent {
  gen: string;
  c?: string;
  r?: string;
}

export interface DoneEvent {
  gen: string;
  message: AssistantMessage;
}

/**
 * A failed answer (`message` is then the answer with its error text kept), or, made by the runner itself, a gen
 * that no longer exists: `gone: true`, `message: null`.
 */
export interface ErrorEvent {
  gen: string;
  message: AssistantMessage | null;
  error: string;
  gone?: true;
}

/** What the page hands to send, regenerate, edit and follow. Absent ones are skipped. */
export interface ChatHandlers {
  start?: (data: StartEvent) => void;
  sync?: (data: SyncEvent) => void;
  delta?: (data: DeltaEvent) => void;
  done?: (data: DoneEvent) => void;
  error?: (data: ErrorEvent) => void;
}

/** An Error of the runner: `status` is the panel's HTTP status, `auth` marks a lapsed login. */
export interface ChatError extends Error {
  status?: number;
  auth?: true;
  /** options(): 'user' (build.js refused the input) or 'bug'. */
  kind?: string;
  /** options(): the input a user error is about. */
  input?: unknown;
}

// ---------- options() ----------

/** options(form, ctx): the values of one mode of the page's form. */
export interface OptionsForm {
  mode?: string;
  values?: Record<string, unknown>;
}

/** What the page gives besides the form (`plugin` and `page` are filled in when missing). */
export interface OptionsContext {
  plugin?: string;
  page?: unknown;
  machine?: unknown;
  settings?: unknown;
  chat?: { thinking?: unknown; vision?: unknown; model?: unknown };
  [extra: string]: unknown;
}

export interface OptionsResult {
  options: Record<string, unknown>;
}

/** An input of the plugin's `page:` spec (static/guide.html). Only what the runner reads is named. */
export interface SpecInput {
  id?: string;
  type?: string;
  [extra: string]: unknown;
}

/** The plugin's normalised `page:` spec. Only what the runner reads is named. */
export interface ChatSpec {
  build?: string;
  modes?: { id?: string; [extra: string]: unknown }[];
  inputs?: unknown[];
  [extra: string]: unknown;
}

/** One entry of page.machines(): what the caps cache reads of it. */
export interface ChatMachine {
  key?: string;
  instance?: { nonce?: unknown; deploy?: unknown; ready_at?: unknown; [extra: string]: unknown } | null;
  [extra: string]: unknown;
}

/** What the runner needs from the page (static/runners.js, the header comment of the openai-chat runner). */
export interface ChatRunnerPage {
  /** The plugin's id. */
  plugin: string;
  /** The plugin's normalised `page:` spec (a non-object counts as an empty one). */
  spec?: unknown;
  /** The plugin's name for messages (else the id). */
  pluginName?: () => string;
  /** The selected machine's key, `account/session` ('' when none). */
  machineKey?: () => string;
  /** The machines with their deployments; `instance.nonce`, else `deploy`, else `ready_at` tells deployments apart. */
  machines?: () => unknown;
  /** For options() without a build file, read by `resolve`: the machine, a list, a setting, a default. */
  machine?: () => unknown;
  list?: (name: string) => unknown;
  setting?: (id: string) => unknown;
  defaultOf?: (id: string) => unknown;
  /**
   * The package of the installed plugin (the old code asked the global `pluginById(plugin).package`): the build
   * box's key changes with it. Absent: ''.
   */
  pluginPackage?: () => string | undefined;
  /**
   * The inputs of a mode (the old code asked the global `PageGen.modeInputs(spec, mode)` when it existed). Absent:
   * the spec's inputs without notes and without an id.
   */
  modeInputs?: (spec: ChatSpec, mode: unknown) => SpecInput[];
  /**
   * options() without a build file: an input's value as build.js would get it (the old `PageParts.resolve(input,
   * value, page)` of static/components.js, which draws on the whole of that file: see index.ts).
   */
  resolve?: (input: SpecInput, value: unknown, page: ChatRunnerPage) => unknown;
  /** A 401 from the panel (the old runner called the global `showLogin()`). */
  onUnauthorized: () => void;
}

export interface ChatPresets {
  list(): Promise<ChatPreset[]>;
  add(name: string, system: string): Promise<ChatPreset>;
  patch(id: string, fields: PresetPatch): Promise<ChatPreset>;
  remove(id: string): Promise<void>;
}

/** The runner (docs/architecture.md; the members of the old object, one for one). */
export interface ChatRunner {
  kind: 'openai-chat';
  caps(machineKey?: string | null): Promise<ChatCaps>;
  list(query?: ListQuery): Promise<ConversationList>;
  load(id: string): Promise<Conversation>;
  patch(id: string, fields: ConversationPatch): Promise<ConversationSummary>;
  remove(id: string): Promise<void>;
  send(body: ChatRequestBody, handlers?: ChatHandlers): Promise<void>;
  regenerate(body: ChatRequestBody, handlers?: ChatHandlers): Promise<void>;
  edit(body: ChatRequestBody, handlers?: ChatHandlers): Promise<void>;
  follow(gen: string, handlers?: ChatHandlers): Promise<void>;
  /** The answer as it stands after the stop (null when the panel sends none). */
  stop(gen: string): Promise<AssistantMessage | null>;
  setActive(id: string, mid: string, n: number): Promise<AssistantMessage>;
  removeMessage(id: string, mid: string): Promise<void>;
  presets: ChatPresets;
  options(form?: OptionsForm, ctx?: OptionsContext): Promise<OptionsResult>;
  exportUrl(id: string): string;
  fileUrl(name: string, size?: string): string;
  dispose(): void;
}
