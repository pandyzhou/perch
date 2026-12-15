// The 终端 tab: code run on a held machine (GET/POST /api/accounts/<id>/exec, the exec_* events).

/** How a run ended. */
export interface ExecResult {
  ok: boolean;
  exit_code?: number | null;
  timed_out?: boolean;
  cancelled?: boolean;
  duration_ms: number;
}

/** The current or last run on one machine of an account (one per session). */
export interface ExecSnapshot {
  run_id: number;
  /** "python" or "shell". */
  lang: string;
  code: string;
  /** "web" for a run of the panel's page, "mcp" for one an MCP client started. */
  source?: string;
  /** The machine (its session name). */
  session: string;
  started_at: number;
  timeout_secs: number;
  running: boolean;
  output: string;
  result?: ExecResult | null;
}

/** GET /api/accounts/<id>/exec */
export interface ExecList {
  execs: ExecSnapshot[];
}

/** POST /api/accounts/<id>/exec: the run's id and, usually, its snapshot. */
export interface ExecStarted {
  run_id: number;
  exec?: ExecSnapshot;
}

/** POST /api/accounts/<id>/kernel/restart */
export interface KernelRestart {
  ok: boolean;
  summary?: string;
}

/** What the exec_* events carry. */
export interface ExecStartEvent { account: string; exec: ExecSnapshot }
export interface ExecOutputEvent { account: string; run_id: number; text: string }
export interface ExecDoneEvent { account: string; run_id: number; result: ExecResult }
