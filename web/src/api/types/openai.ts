// The API tab: the panel's OpenAI-compatible chat API and its tokens (GET /api/openai, /api/openai/tokens...).
// Fields marked "maybe" are the ones the mock leaves out or fills differently from time to time; the old
// front end (static/app.js, the API tab) treats them as optional, and so does this one.

/** requests / errors / tokens of one period (a day, 30 days, or all of the time). */
export interface OpenaiUsageSum {
  requests: number;
  errors?: number;
  prompt_tokens: number;
  completion_tokens: number;
}

/** A token's usage: the totals, and the sums of today and the last 30 days. */
export interface OpenaiTokenUsage extends OpenaiUsageSum {
  today?: OpenaiUsageSum;
  last30?: OpenaiUsageSum;
}

/** A token as the list shows it (never its secret: that is only in the answer that made it). */
export interface OpenaiToken {
  id: string;
  name: string;
  /** The first characters of the secret, "cgk-" and eight more. */
  prefix: string;
  /** Milliseconds since the epoch; maybe missing. */
  created?: number;
  /** When it was revoked (ms); null or absent while it works. */
  revoked_at?: number | null;
  /** The last request with it (ms); 0, null or absent when it never was used. */
  last_used?: number | null;
  usage?: OpenaiTokenUsage;
}

/** A machine that runs a model. */
export interface OpenaiModelInstance {
  account?: string;
  session: string;
  /** The machine's name for people; maybe missing (the session name stands in). */
  label?: string;
  /** Requests being answered by it now. */
  inflight?: number;
}

/** A model that runs now, with the machines that run it. */
export interface OpenaiModel {
  id: string;
  /** The plugin that runs it, and its name (maybe missing). */
  plugin?: string;
  plugin_name?: string;
  instances?: OpenaiModelInstance[];
  /** The context length in tokens (maybe missing or 0). */
  n_ctx?: number;
  vision?: boolean;
}

/** GET /api/openai */
export interface OpenaiView {
  /** The path of the API on the panel's address; "/v1" when absent. */
  base_path?: string;
  tokens?: OpenaiToken[];
  models?: OpenaiModel[];
}

/** POST /api/openai/tokens: the secret (shown once) and the token's list entry. */
export interface OpenaiNewToken {
  token: string;
  item: OpenaiToken;
}

/** One day of a token's usage. `day` is "YYYY-MM-DD" in Beijing time. */
export interface OpenaiDay {
  day: string;
  requests: number;
  errors: number;
  prompt_tokens: number;
  completion_tokens: number;
}

/** GET /api/openai/tokens/<id>/usage?days=30: every day of the range, zeros included, the newest first. */
export interface OpenaiUsageView {
  days?: OpenaiDay[];
}
