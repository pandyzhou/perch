// The types of the comfyui runner (the old `PageRunners.comfyui` of static/runners.js, docs/architecture.md): what it takes from
// the page, the job record it keeps in sessionStorage, a job's file and the runner's interface. The job record, a job's file, the
// waiting files and the addresses are those of the http runner (both keep the same records in the same storage and share the
// waiting files); a ComfyUI job has a queue number and no `ctx`.
import type {
  FileSize,
  HttpError,
  HttpJob,
  HttpJobFile,
  HttpUrls,
  JobCtx,
  ListSources,
  ListValues,
  Obj,
  PendingState,
  WaitingItem,
} from '../http/types';

export type { FileSize, JobCtx, ListSources, ListValues, Obj, PendingState, WaitingItem };

/** A job as the runner keeps and stores it (`cg-page:<plugin>:jobs`): `number` is ComfyUI's queue number, `labels` maps a node id to the progress text, `outputs` an output id to a node id. */
export interface ComfyJob extends HttpJob {
  /** The last known state before the panel stopped holding this machine. */
  lostFrom?: 'queued' | 'running';
  /** Values sent to build.js for this one prompt, after resolving the seed and file names. */
  retryValues?: Obj;
}

/** A job's file: a saved output of a node (a path among the plugin's outputs, split in two). */
export type ComfyJobFile = HttpJobFile;

/** The addresses a page needs (`page.url` of components.js). */
export type ComfyUrls = HttpUrls;

/** The Error of a bug in the plugin's build.js (`.kind` 'bug'), or of a lapsed login. */
export type ComfyError = HttpError;

/**
 * What the runner takes from the page (pagegen.js builds it in the old front end). `jobChanged`, `queue` and `preview` are called
 * without a check, the rest only when the page has it.
 */
export interface ComfyPage {
  /** The plugin's id. */
  plugin: string;
  /** The normalized page spec: lists, outputs, progress.stages and the input with `prompt: true`. */
  spec: unknown;
  /** The plugin's name, for the messages about build.js. */
  pluginName?: () => string;
  /** "account/session" of the selected machine, '' when none. */
  machineKey?: () => string;
  /** The plugin's service on that machine is ready and its agent connected. */
  ready?: () => boolean;
  /** The selected deployment shares its ComfyUI server with other plugins on this machine. */
  sharedComfy?: () => boolean;
  /** The 创作 tab is shown: the socket comes back by itself while this is true or jobs of the machine are open. */
  visible?: (() => boolean) | boolean;
  /** A setting of the plugin; a list `{setting, folder}` is the file names of a `models` one. */
  setting?: (id: string) => unknown;
  /** The waiting file the user picked for the stage (its path), or null. */
  selected?: () => string | null;
  /** The stage shows this waiting file; null: it follows the running job. */
  select?: (path: string | null) => void;
  /** A job changed (full: its status, files or texts; else only its progress); null: several jobs or the waiting files changed. */
  jobChanged: (job: ComfyJob | null, full: boolean) => void;
  /** A job just finished (done), and again once its history brought its files. */
  jobFinished?: (job: ComfyJob) => void;
  /** A live preview of the running job: a blob: URL that the runner revokes when the next one comes or the job ends; null: none any more. */
  preview: (jobId: string | null, url: string | null) => void;
  /** Prompts the service still has to run (every client's), null when unknown. */
  queue: (n: number | null) => void;
  /** The login has lapsed (the old `showLogin()`). */
  onUnauthorized: () => void;
}

/** The job's own side of a submit: the page's ids and values (`jobCtx(...)` plus mode and values). */
export interface ComfySubmitJob {
  mode?: unknown;
  values?: unknown;
}

/** What `submit` resolves to. */
export interface Submitted {
  id: string;
  number: number | null;
  job: ComfyJob;
}

/** The interface of the runner (the http runner's, with the differences the old comment lists, plus `runText`). */
export interface ComfyRunner {
  readonly kind: 'comfyui';
  lists(sources?: ListSources, opts?: { maxAge?: number }): Promise<ListValues>;
  connect(): void;
  close(): void;
  prepareFile(item: unknown): Promise<string>;
  submit(built: unknown, job?: unknown, retry?: { values: Obj; replace?: ComfyJob }): Promise<Submitted>;
  cancel(job: ComfyJob): Promise<void>;
  recover(given?: ComfyJob[]): Promise<void>;
  fileUrl(file: unknown, size?: FileSize): string;
  list(name: string): readonly string[] | null;
  listsNow(): ListValues;
  staleLists(): void;
  watchLog(log: unknown): boolean;
  runText(prompt: unknown, node: unknown, opts?: { timeoutMs?: number }): Promise<string>;
  readonly jobs: ComfyJob[];
  machineJobs(): ComfyJob[];
  jobCtx(mode: string, index?: number, count?: number): JobCtx;
  removeJob(job: ComfyJob): void;
  clearJobs(scope?: 'interrupted'): void;
  saveJobs(): void;
  pending: PendingState;
  waiting(): WaitingItem[];
  loadPending(): Promise<void>;
  libraryChanged(change?: unknown): void;
  decide(items: unknown, keep: boolean): Promise<void>;
  stageError(path: string): void;
  waitingLoaded(): boolean;
  isDecided(path: string): boolean;
  url: ComfyUrls;
  base(machine?: string): string;
  outPath(file: { subfolder?: string; filename: string }): string;
  libPath(rel: string): string;
  relPath(lib: string): string;
  keptPath(file: unknown): string | null;
  isPending(file: unknown): boolean;
  dispose(): void;
}
