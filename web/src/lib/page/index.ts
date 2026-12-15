// The plugin pages' definition and the values of their forms, as pure functions (no DOM): the React front end's
// port of what static/pagegen.js ("the spec" and loadForm, machineList) and static/components.js (the defaults, clean
// and resolve of the inputs, and the decisions of form()) do for a page that a plugin's `page:` section generates.
// The first user is the chat page's 参数 form (plugins/llama-chat: `toggle` and `number` inputs).
//
// INPUT TYPES. Ported, with the clean and resolve of their parts line by line: text, textarea, number, count, toggle,
// select, seed, size, images, audio, loras and note (every type of the old PageParts). `image` is no type of the old
// parts (clean gave the value back, resolve too) and is not in the table. They are entries of a table
// (registerInputType(type, {clean, resolve}), isPortedType(type)); a type that is not in it behaves like this:
//   clean(spec, v, page)     the value `v` as it is; when there is none (null or undefined) defaultValue(spec, page)
//                            (the old clean returned `v` itself, also when it was missing)
//   resolve(spec, v, page)   undefined (the old resolve returned `v`)
//   loadForm                 therefore holds the stored value, or the default, of such an input, uncleaned
//   formLayout               lays out every type (pass `known` to leave out the ones that have no part to draw)
// defaultValue and TYPE_DEFAULT know every type: TYPE_DEFAULT is the old table, whole.
//
// fields.ts: what the text, textarea and select parts decide (selectOptions, selectView, validateInput; the note has nothing to decide).
// inputs.ts: the clean / resolve of the later types, and what their parts decide without a DOM (size's chips and steps,
// the seed's words, the LoRA rows' names and labels).
// formState.ts: persistForm, migrateForms, migrateJobs, resolveValues, isEmpty, requiredFailure, uploadingFailure, reuseForm.
// pages.ts: pageSpecOk, migrateId, ownerOf, modeTag, modeLabel, bugText, kindOfName, randomSeed and their constants.
// sideView.ts: what the side column draws (the stage, the strip, the verdict box, the job rows).
// sideText.ts: stageState, statusText, verdictText, and the params table's formatValue, genericRows, freeTexts, rowKind.
// viewActions.ts: the buttons a page offers for a picture (复用参数, 复制提示词, 拿去…, the verdict) and the rows of the settings block, as plain data.
// testInput.ts: the editor's 试运行 input for a plugin whose page is not open.
// Not here: the parts' `create` (the DOM), the page object (its machine, lists and runner), testInput's branch with a page.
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
  isDynamic,
  dynamicChoices,
  followFile,
} from './values';
export {
  seed, size, images, audio, loras, note, seedView, seedFromInput, parseAspect, sizeAspects, sizeCustom, sizeMps, sizeOf, sizeView, sizePick,
  sizeEditSide, sizeSettleSide, cleanImages, cleanAudio, persistImages, persistAudio, loraInfo, loraShort, loraLabel, loraNames, loraKnown,
  loraView, loraRowView, loraNewRow, loraAddDisabled, loraEmptyText, loraTriggers,
} from './inputs';
export type { SizeValue, SizeChip, SizeView } from './inputs';
export {
  addImageFiles, addLibraryPicks, acceptKeys, acceptAttr, typeNames, slotLabel, dropText, roomLeft, thumbOf, retryOf, IMAGE_TYPES,
} from './imagesInput';
export type { ImageItem, ImagesAdded, ImageUrls } from './imagesInput';
export { persistForm, migrateForms, migrateJobs, resolveValues, isEmpty, requiredFailure, uploadingFailure, reuseForm } from './formState';
export type { StoredForms, ResolveOptions } from './formState';
export {
  FILE_INPUTS, RUNNERS, MIGRATE, KINDS, randomSeed, kindOfName, pageSpecOk, migrateId, ownerOf, bugText, modeTag, modeLabel,
} from './pages';
export type { PluginLike, PageLookup, PictureLike } from './pages';
export { stageState, statusText, verdictText, pendingFile, secs, formatValue, genericRows, freeTexts, rowKind } from './sideText';
export type { StageJob, StageFile, StagePage, RowsPage } from './sideText';
export {
  NOUN, UNIT, fileOutput, filePath, pctOf, stageHint, stageStateOf, stageView, stripView, modeTagOf, reviewView, textOf, jobRowView, jobListView,
} from './sideView';
export type { FileKind, SideState, FileUrls, StageView, StripView, ReviewView, JobThumbView, JobRowView } from './sideView';
export {
  WAITING_NOTE, KEEP_LABEL, DISCARD_LABEL, READING, metaOf, verdictPlan, planActions, ownPageNote, paramRows, usedImages,
} from './viewActions';
export type { ActionItem, ActionsPage, PlannedAction, VerdictPlan, ParamRow, ParamsPage } from './viewActions';
export { testInput } from './testInput';
export type { TestInput } from './testInput';
export { nameEntry, staticOptions, selectOptions, selectView, validateInput } from './fields';
// The sound input's decisions (the images' own addLibraryPicks and slotLabel are exported above: these two are reached as audioInput's)
export {
  AUDIO_TYPES, audioKeys, fileExt, audioOk, looksAudio, isAudioFile, baseName, audioAccept, audioView, audioHelp, showSlotTag, audioTools, swapTools,
  knownPath, itemTitle, itemSrc, needsTitles, fillKnown, rowKeys, browserMaker, addAudioFiles, addRecording, storedItem, pad2, stampName, stampTitle,
  recClock, recTitle, REC_TEXT, micError,
} from './audioInput';
export type { AudioItem, AudioView, AudioTools, KnownSound, Maker, AddResult, Recording, LibPick, PickResult, UploadAnswer } from './audioInput';
export type { SelectOption, SelectView } from './fields';
export { formLayout, whenHolds } from './layout';
export type { LayoutItem, GroupBlock, LayoutBlock, AdvancedLayout, FormLayout } from './layout';
export { machineList } from './machineList';
export type { MachineEntry, MachineInstanceView } from './machineList';
export type { PageSpec, PageMode, PageInput, PageView, SpecLike, InputType, Rec, ExpandChoices } from './types';
export {
  EXPAND_MODELS, EXPAND_WHAT, EXPAND_NOT_SET, EXPAND_IDLE, expandKey, savedModel, chosenModel, modelNames, modelEntries, modelTitle, apart, expandingNote,
  expandedNote, expandButtonText, canExpand, expandBegin, expandDone, expandFail, expandUndo, expandForeign, usableGroups, leadPattern, isLead, findWord,
  cutWord, splitLead, joinLead, toggleWord, insertWord, wordMatches, triggerButtonText, triggerView, onlyWord,
} from './promptExtras';
export type { ExpandModel, ModelEntry, ExpandRun, TriggerWord, TriggerGroup, TriggerSet, ToggleResult, Caret, ChipView, GroupView, TriggerView } from './promptExtras';
