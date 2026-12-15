// The shapes of a plugin's `page:` definition and of what the form code reads of the page around it
// (static/pagegen.js: normalizePage; static/components.js: "THE `page` OBJECT"; guide.html: the `page:` reference).
//
// The definition comes from the panel as `unknown` (GET /api/plugins, `Plugin.page`); normalizePage is where it is
// checked. What it keeps of a field the plugin wrote is whatever was written: a field of a wrong type is not
// repaired (the old code did not), so these types say what a well-formed definition holds, and the functions of
// this folder read the fields that matter defensively, as the old ones did.

import type { SoundHost } from './audioInput';

/** Any object read as a record. */
export type Rec = Record<string, unknown>;

/** One input of a page (`inputs:` of plugin.yaml). Only what several parts read is named. */
export interface PageInput {
  id?: string;
  /** Always there in a normalized page (normalizePage drops inputs without one). */
  type?: string;
  label?: string;
  /** Which modes have it; absent or empty: all of them. */
  modes?: string[];
  /** 'basic' (normalizePage fills it) or 'advanced'. */
  section?: string;
  /** Inputs with the same group next to each other share a grid (`groups:`). */
  group?: string;
  /** `{<input id>: <value> | [<value>...]}`: shown when every named input has one of the values. */
  when?: unknown;
  default?: unknown;
  [extra: string]: unknown;
}

/** One mode of a page (`modes:`), with the defaults normalizePage fills in. */
export interface PageMode {
  id: string;
  label?: unknown;
  sub: unknown;
  color: unknown;
  hint: unknown;
  /** `{<input id>: <default>}`: the mode's default of an input. */
  defaults: Rec;
  /** `{<input id>: {<field>: <value>}}`: fields of an input that this mode replaces. */
  override: Rec;
  [extra: string]: unknown;
}

/** What normalizePage returns (the old `PageGen.normalizePage`). */
export interface PageSpec {
  runner: string;
  layout: string;
  /** Absent for a chat page that names none. */
  build?: string;
  deploy_hint: string;
  web_ui_hint: string;
  lists: Rec;
  modes: PageMode[];
  inputs: PageInput[];
  groups: Rec;
  outputs: Rec[];
  actions: Rec[];
  progress: { stages: Rec; [extra: string]: unknown };
  submit: { label: unknown; many: unknown; [extra: string]: unknown };
  /** An object `{label, keep, ...}` when the plugin wrote one; the plugin's value otherwise (`true` stays `true`). */
  reset?: unknown;
  advanced_label: string;
  title?: string;
  [extra: string]: unknown;
}

/**
 * What the functions that read "the spec" need of it: not necessarily a normalized one (the old code was called
 * with a raw one in places, and ChatRunnerPage.modeInputs hands it the runner's `ChatSpec`). The functions read
 * `inputs` and `modes` as arrays, like the old ones, which threw on a truthy non-array.
 */
export interface SpecLike {
  inputs?: unknown;
  modes?: unknown;
  [extra: string]: unknown;
}

/** What `page.expandChoices()` answers. */
export interface ExpandChoices {
  external?: boolean;
  machine?: boolean;
  externalName?: string;
  machineName?: string;
}

/**
 * The `page` object that the parts of static/components.js are given, as far as clean / resolve / the layout read it
 * (components.js, "THE `page` OBJECT"). Every member is optional: a missing one answers as in the old code.
 */
export interface PageView {
  spec?: unknown;
  mode?: () => string;
  modeById?: (id: string) => PageMode | null;
  /** The default of an input in the mode shown: the mode's, else the input's; undefined when there is none. */
  defaultOf?: (id: string) => unknown;
  /** The selected machine `{key, session, label, vram_gb, variant, variant_name, env}` or null. */
  machine?: () => unknown;
  /** A machine-read list of `page.lists`: string[], or null for "not known". */
  list?: (name: string) => unknown;
  /** A setting of the plugin. */
  setting?: (id: string) => unknown;
  /** The plugin's id (the 扩写 row keeps its model choice under it). */
  plugin?: string;
  /** What Ctrl+Enter in a prompt box does when the form has no `onSubmit`. */
  submit?: () => void;
  /** 扩写 of a prompt with `model` ('machine' or 'external'): the expanded text. Without it a prompt has no 扩写 row. */
  expand?: (model: string, text: string) => Promise<unknown>;
  /** The two models of the 扩写 row: whether each can be used and the name each is known by ('' while not known). */
  expandChoices?: () => ExpandChoices;
  /**
   * Where the sounds of an input live while their files go to the 素材库, as of the mode shown now: an upload writes back to the mode it began
   * in, also when another mode is shown by the time it ends (the plugin page has it; a page without it keeps the list of the part itself).
   */
  soundHost?: (id: string) => SoundHost;
  // No index signature on purpose: an interface such as ChatRunnerPage (static/chat.js's page) must be assignable here.
}

/** An input type's own clean and resolve (the `clean` / `resolve` of a `P[type]` of components.js). */
export interface InputType {
  /** A stored (or missing) value → the value the form holds. */
  clean: (spec: PageInput, value: unknown, page: PageView) => unknown;
  /** The value as build.js gets it. */
  resolve: (spec: PageInput, value: unknown, page: PageView) => unknown;
}
