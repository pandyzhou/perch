// The Markdown renderer and code highlighter for the chat page, ported from static/markdown.js.
// It has the interface of the old `window.Md`: render, stream, highlight, languages. Model output is
// untrusted, so everything is built as DOM nodes (no innerHTML, no HTML strings, no eval).
import { render } from './build';
import { highlight, languages } from './highlight';
import { stream } from './stream';

export type { MdStream } from './stream';
export { render, stream, highlight, languages };

/** The old `window.Md` object. */
export const Md = { render, stream, highlight, languages };
