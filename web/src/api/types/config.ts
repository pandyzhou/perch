// The 抢机 tab: the task settings every account shares (GET/PUT /api/config) and the live log (GET /api/logs, the `log` event).

/** One candidate machine shape the grabber tries. */
export interface Candidate {
  /** "gpu", "tpu" or "cpu". */
  kind: string;
  /** The model ("T4", "v6e1"); empty for a CPU. */
  model: string;
  /** The high-memory variant. */
  high_mem: boolean;
  enabled: boolean;
  /** The account that grabs with this row; an old row has none (the default account's). */
  account?: string;
}

/** The task settings (shared by all accounts). Fields this front end does not know are kept when saving. */
export interface TaskConfig {
  candidates: Candidate[];
  interval_secs: number;
  jitter_secs: number;
  max_rounds: number;
  attempt_timeout_secs: number;
  cli_assign_retries: number;
  keepalive_enabled: boolean;
  keepalive_interval_secs: number;
  regrab_on_lost: boolean;
  gpu_warm: boolean;
  [more: string]: unknown;
}

/** The number fields of the task settings. */
export type TaskNumberKey =
  | 'interval_secs' | 'jitter_secs' | 'max_rounds' | 'attempt_timeout_secs' | 'cli_assign_retries' | 'keepalive_interval_secs';

/** The two check boxes of the task settings. */
export type TaskFlagKey = 'keepalive_enabled' | 'regrab_on_lost' | 'gpu_warm';

/** What is typed in the number fields (text, as the input holds it). */
export type TaskDraft = Record<TaskNumberKey, string>;

/** One line of the live log. */
export interface LogEntry {
  /** Grows with every line; a server restart starts over. */
  id: number;
  /** Milliseconds since 1970. */
  ts: number;
  /** "info", "warn", "error" or "success". */
  level: string;
  msg: string;
  /** The account the line is about, when it is about one. */
  account?: string | null;
}

/** GET /api/logs */
export interface LogsView {
  logs: LogEntry[];
}
