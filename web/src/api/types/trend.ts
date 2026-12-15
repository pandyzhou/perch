// The 状态 page's 历史趋势 dialog: GET /api/accounts/<id>/metrics?range=&session= (src/probe.rs `metrics::series`, src/web.rs `metrics_get`).

/** The ranges the panel knows (`metrics::preset`). */
export type TrendRange = '1h' | '6h' | '24h' | '3d' | '7d' | '30d';

/** One bucket of the chart: the mean of each metric as a percent of its capacity (null: the bucket had no value for it). */
export interface TrendPoint {
  /** Bucket start, ms. */
  t: number;
  gpu: number | null;
  vram: number | null;
  cpu: number | null;
  mem: number | null;
  disk: number | null;
  /** Samples averaged into the bucket. */
  n: number;
  /** The machine reporting at the end of the bucket. */
  session: string;
}

/** A machine seen in the range, with the time it reported. */
export interface TrendSession {
  name: string;
  gpu: string | null;
  from: number;
  to: number;
}

export interface TrendSeries {
  range: string;
  /** The machine the points belong to (null when nothing was reported). */
  selected: string | null;
  start: number;
  end: number;
  bucket_ms: number;
  /** Only buckets that have samples, oldest first. */
  points: TrendPoint[];
  sessions: TrendSession[];
}

/** What the account's saved history takes up. */
export interface TrendStorage {
  bytes: number;
  oldest_day: string | null;
}

export interface TrendView {
  series: TrendSeries;
  storage: TrendStorage;
}
