// The 设置 tab: the 扩写 part of GET/PUT /api/settings, POST /api/expand and POST /api/expand/models (static/app.js, src/expand.rs).

/** The two kinds of service the outside model can be. */
export type ExpandKind = 'openai' | 'anthropic';

/** `settings.expand` as the panel shows it: the key itself is never sent, only whether there is one and its end. */
export interface ExpandSettings {
  kind?: string;
  base_url?: string;
  model?: string;
  /** The saved instruction; empty = the default one. */
  system?: string;
  system_default?: string;
  key_set?: boolean;
  key_tail?: string;
  /** An outside model is set up (address, model and key). */
  configured?: boolean;
}

/** What PUT /api/settings takes for the 扩写 card (a field left out stays as it is). */
export interface ExpandChange {
  kind?: ExpandKind;
  base_url?: string;
  model?: string;
  system?: string;
  /** Only when one was typed; an empty text deletes the saved key. */
  api_key?: string;
}

/** What POST /api/expand/models takes: the card as it is now, nothing saved. */
export interface ExpandModelsRequest {
  kind: ExpandKind;
  base_url: string;
  api_key?: string;
}

/** One model of the list a service gives. */
export interface ExpandModel {
  id: string;
  name?: string;
}

/** POST /api/expand/models */
export interface ExpandModelsAnswer {
  models?: unknown;
}

/** POST /api/expand */
export interface ExpandAnswer {
  text?: string;
}
