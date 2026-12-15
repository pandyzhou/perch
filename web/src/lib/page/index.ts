// The plugin pages' definition and the values of their forms, as pure functions (no DOM): the React front end's
// port of what static/pagegen.js ("the spec" and loadForm, machineList) and static/components.js (the defaults, clean
// and resolve of the inputs, and the decisions of form()) do for a page that a plugin's `page:` section generates.
// The first user is the chat page's 参数 form (plugins/llama-chat: `toggle` and `number` inputs).
//
// INPUT TYPES. Ported, with the clean and resolve of their parts line by line: text, textarea, number, toggle,
// select. Not ported: count, seed, size, images, image, audio, loras, note and every other type. They are entries of a
// table (registerInputType(type, {clean, resolve}), isPortedType(type)); a type that is not in it behaves like this:
//   clean(spec, v, page)     the value `v` as it is; when there is none (null or undefined) defaultValue(spec, page)
//                            (the old clean returned `v` itself, also when it was missing)
//   resolve(spec, v, page)   undefined (the old resolve returned `v`)
//   loadForm                 therefore holds the stored value, or the default, of such an input, uncleaned
//   formLayout               lays out every type (pass `known` to leave out the ones that have no part to draw)
// defaultValue and TYPE_DEFAULT know every type: TYPE_DEFAULT is the old table, whole.
//
// Not here: the parts' `create` (the DOM), selectOptions / staticOptions (the options a select draws), validation
// (required, pattern), persistForm, resolveValues, requiredFailure, reuseForm: nothing the chat page's form needs.
export { normalizePage, modeOf, inMode, modeInputs, specFor, defaultIn, modeView } from './spec';
export {
  TYPE_DEFAULT,
  defaultValue,
  resolveRef,
  cleanNumber,
  clean,
  resolve,
  loadForm,
  registerInputType,
  isPortedType,
} from './values';
export { formLayout, whenHolds } from './layout';
export type { LayoutItem, GroupBlock, LayoutBlock, AdvancedLayout, FormLayout } from './layout';
export { machineList } from './machineList';
export type { MachineEntry, MachineInstanceView } from './machineList';
export type { PageSpec, PageMode, PageInput, PageView, SpecLike, InputType, Rec } from './types';
