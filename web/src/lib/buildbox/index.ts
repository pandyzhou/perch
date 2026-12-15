// The build box of the React front end, parent side: ported from static/runners.js (the old `BuildBox`).
// Used by the chat page and the plugin file editor to run a plugin's build.js in the sandboxed frame.
export { createBuildBox, getBuildBox } from './buildbox';
export type { BuildBox, BuildBoxConfig } from './buildbox';
export type { BuildError, BuildMode, CheckResult, LoadResult } from './protocol';
