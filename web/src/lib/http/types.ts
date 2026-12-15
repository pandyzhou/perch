// The types of the http runner (the old `PageRunners.http` of static/runners.js, docs/architecture.md): what it takes from the
// page, the job record it keeps in sessionStorage, a job's file, a waiting file and the runner's interface. The old code
// never checked what it was given; a member the code only reads after `typeof ... === 'function'` is optional here.

/** A plain object (not null, not an array). */
export type Obj = Record<string, unknown>;

/** What a job file is: a path among the plugin's outputs, split in two (gen/new/x.wav is `gen/new` and `x.wav`). */
export interface HttpJobFile {
  kind: string;
  filename: string;
  subfolder: string;
  type: 'output';
  /** The user's verdict: kept, discarded, or decided in another tab ('elsewhere'). */
  verdict?: 'keep' | 'discard' | 'elsewhere';
  /** Where a kept file is in the 素材库 (a path under generated/ or uploads/, or one under the plugin's folder). */
  kept?: string;
  /** The panel has listed the file. */
  seen?: boolean;
  /** Neither the machine nor the panel could show it. */
  gone?: boolean;
}

/** The ids of a job's build context (build.js's `ctx.job`). */
export interface JobCtx {
  index: number;
  count: number;
  stamp: string;
  prefix: string;
}

/** A request path of parse (the poll or the cancel): the path as build.js wrote it. */
export interface PollRequest {
  method: string;
  path: string;
  after_ms?: number;
  state?: unknown;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'lost';

/** A job as the runner keeps and stores it (`cg-page:<plugin>:jobs`). The members after `ctx` come with the following. */
export interface HttpJob {
  id: string;
  machine: string;
  mode: string | undefined;
  /** The http runner has no queue number (null); ComfyUI's answer to a prompt has one. */
  number: number | null;
  at: number;
  status: JobStatus;
  meta: Obj;
  labels: Obj;
  outputs: Obj;
  files: HttpJobFile[];
  texts: Record<string, string>;
  /** The http runner's jobs carry the ids of their build context; a ComfyUI job has none. */
  ctx?: JobCtx;
  poll?: PollRequest | null;
  cancel?: PollRequest | null;
  queue?: number;
  started?: number;
  stage?: string;
  value?: number;
  max?: number;
  ended?: number;
  error?: string;
}

/** A file of the panel's pending list (GET /api/library/pending), its path among the outputs. */
export interface PendingItem {
  path: string;
  mtime?: number;
  size?: number;
  width?: number;
  height?: number;
  kind?: string;
  params?: unknown;
  [extra: string]: unknown;
}

/** A waiting file: the panel's, this tab's finished job's, or both joined. */
export interface WaitingItem {
  path: string;
  name: string;
  at: number;
  meta: unknown;
  mtime?: number | undefined;
  size?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  kind: string;
  stored: boolean;
  job: HttpJob | null;
  file: HttpJobFile | null;
  params?: unknown;
  src?: string;
  thumb?: string;
}

/** The panel's list of waiting files and the state of reading it. */
export interface PendingState {
  items: PendingItem[];
  loaded: boolean;
  loading: boolean;
  again: boolean;
  dirty: boolean;
}

/** The addresses a page needs (`page.url` of components.js). */
export interface HttpUrls {
  libFile: (path: string, mtime?: unknown) => string;
  libThumb: (path: string, mtime?: unknown) => string;
  libView: (path: string, mtime?: unknown) => string;
  inputThumb: (name: string) => string;
  inputView: (name: string) => string;
  fileView: (file: unknown) => string;
  keptThumb: (file: unknown) => string | null;
  keptFile: (file: unknown) => string | null;
  keptView: (file: unknown) => string | null;
}

/** '' (the file), 'thumb' or 'view' (the enlarged view's JPEG). */
export type FileSize = '' | 'thumb' | 'view' | undefined;

/** The change a `library` event reports. */
export interface LibraryChange {
  section?: string;
  plugin?: string;
  path?: string;
  [extra: string]: unknown;
}

/**
 * What the runner takes from the page (pagegen.js builds it in the old front end). `jobChanged` and `queue` are called without
 * a check, the rest only when the page has it.
 */
export interface HttpPage {
  /** The plugin's id. */
  plugin: string;
  /** The normalized page spec: lists, outputs, inputs (the one with `prompt: true`), http.view, build. */
  spec: unknown;
  /** The plugin's name, for the messages about build.js. */
  pluginName?: () => string;
  /** "account/session" of the selected machine, '' when none. */
  machineKey?: () => string;
  /** The plugin's service on that machine is ready and its agent connected. */
  ready?: () => boolean;
  /** The 创作 tab is shown. */
  visible?: (() => boolean) | boolean;
  /** A setting of the plugin; a list `{setting, folder}` is the file names of a `models` one. */
  setting?: (id: string) => unknown;
  /** The waiting file the user picked for the stage (its path), or null. */
  selected?: () => string | null;
  /** The stage shows this waiting file; null: it follows the running job. */
  select?: (path: string | null) => void;
  /** A job changed (full: its status, files or texts; else only its progress); null: several jobs or the waiting files changed. */
  jobChanged: (job: HttpJob | null, full: boolean) => void;
  /** A job just finished (done), and again once its history brought its files. */
  jobFinished?: (job: HttpJob) => void;
  /** A live preview of the running job (the http runner reports none). */
  preview?: (jobId: string | null, url: string | null) => void;
  /** Prompts the service still has to run, null when unknown. */
  queue: (n: number | null) => void;
  /** The file of a form's file input, when the page keeps it (an item of `values[input]`). */
  fileItem?: (input: string, index: number) => unknown;
  /** The installed package of the plugin: the build box keeps build.js under `<plugin>@<package>` (the old `pluginById(plugin).package`). */
  pluginPackage?: () => string | null | undefined;
  /** The login has lapsed (the old `showLogin()`). */
  onUnauthorized: () => void;
}

/** What `submit` gets from build.js: the request, and the meta kept with the job. */
export interface BuiltRequest {
  request?: unknown;
  meta?: unknown;
}

/** The job's own side of a submit: the page's ids and values. */
export interface SubmitJob {
  mode?: unknown;
  values?: unknown;
  index?: number;
  count?: number;
  stamp?: string;
  prefix?: string;
  /** The page's build ctx (parse gets it plus poll and elapsed_ms). */
  ctx?: unknown;
}

/** The lists a page asks for: `{get, pick}` and `{setting, folder}` are read, other kinds are left out. */
export type ListSources = Record<string, unknown>;

/** The lists known: an array of names, or null (unknown). The arrays read from the machine are frozen. */
export type ListValues = Record<string, readonly string[] | null>;

export interface HttpError extends Error {
  kind?: 'bug' | 'user';
  network?: true;
  proxy?: true;
  auth?: true;
}

/** The interface of the runner (the same as the comfyui runner's, with the differences the old comment lists). */
export interface HttpRunner {
  readonly kind: 'http';
  lists(sources?: ListSources, opts?: { maxAge?: number }): Promise<ListValues>;
  connect(): void;
  close(): void;
  prepareFile(item: unknown): Promise<string>;
  submit(built: unknown, job?: unknown): Promise<{ id: string; number: null; job: HttpJob }>;
  cancel(job: HttpJob): Promise<void>;
  recover(given?: HttpJob[]): Promise<void>;
  fileUrl(file: unknown, size?: FileSize): string;
  list(name: string): readonly string[] | null;
  listsNow(): ListValues;
  staleLists(): void;
  watchLog(): false;
  readonly jobs: HttpJob[];
  machineJobs(): HttpJob[];
  jobCtx(mode: string, index?: number, count?: number): JobCtx;
  removeJob(job: HttpJob): void;
  clearJobs(): void;
  saveJobs(): void;
  pending: PendingState;
  waiting(): WaitingItem[];
  loadPending(): Promise<void>;
  libraryChanged(change?: unknown): void;
  decide(items: unknown, keep: boolean): Promise<void>;
  stageError(path: string): void;
  waitingLoaded(): boolean;
  isDecided(path: string): boolean;
  url: HttpUrls;
  base(machine?: string): string;
  outPath(file: { subfolder?: string; filename: string }): string;
  libPath(rel: string): string;
  relPath(lib: string): string;
  keptPath(file: unknown): string | null;
  isPending(file: unknown): boolean;
  dispose(): void;
}
