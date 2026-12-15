// The chat runner of the React front end (the old `PageRunners['openai-chat']` of static/runners.js) and the SSE
// line parser it reads the answers with.
//
// `PageParts.resolve` (static/components.js) is NOT ported here: it dispatches on the input's type to the `resolve` of
// each part (text, number, toggle, select, seed, size, images, audio, loras ...), and those draw on the rest of the
// 3000-line file (defaults, the machine's lists and env, the library's pictures and sounds, the DOM parts). The page
// passes it as `page.resolve`, as it passes `page.modeInputs` for the old `PageGen.modeInputs`.
export { createChatRunner } from './runner';
export { chatHttpError, authError } from './errors';
export { sseParser } from './sse';
export type { SseHandler } from './sse';
export type * from './types';
