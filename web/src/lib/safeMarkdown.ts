// A safety net around the Markdown renderer for the chat page: if the renderer ever throws, that one box shows its
// text as plain text, an error goes to the console, and the other messages and the page are not touched.
import type { MdStream } from './markdown';

/** The part of the renderer the net needs (the `Md` object of lib/markdown). */
export interface MdLike<B> {
  render(text: unknown): Node;
  stream(box: B, onError?: (e: unknown) => void): MdStream;
}

/** The parts of the outside world the net uses; the page's own are the defaults. */
export interface SafeEnv {
  log?: (...args: unknown[]) => void;
  plain?: (text: string) => Node;
}

/** The text as one plain block, line breaks kept (what the renderer itself shows for a text over its size limit). */
export function plainBlock(text: string): Node {
  const d = document.createElement('div');
  d.className = 'md md-plain';
  d.style.whiteSpace = 'pre-wrap';
  d.textContent = text;
  return d;
}

const asText = (t: unknown): string => String(t == null ? '' : t);

/** `md.render(text)`; when it throws, the text as a plain block. */
export function renderSafe<B>(md: MdLike<B>, text: unknown, env: SafeEnv = {}): Node {
  try {
    return md.render(text);
  } catch (e) {
    (env.log ?? console.error)('Markdown render failed, showing the text as plain text', e);
    return (env.plain ?? plainBlock)(asText(text));
  }
}

/**
 * `md.stream(box)` that does not throw: when drawing fails (on update, on done, or later, in the frame the renderer
 * draws in), the box shows the latest text as plain text, once logged, and every later update only sets that text.
 */
export function streamSafe<B extends { replaceChildren(...nodes: Node[]): void }>(md: MdLike<B>, box: B, env: SafeEnv = {}): MdStream {
  let latest = '';
  let failed = false;
  const plain = env.plain ?? plainBlock;
  const show = (): void => box.replaceChildren(plain(latest));
  const fail = (e: unknown): void => {
    if (!failed) (env.log ?? console.error)('Markdown stream failed, showing the text as plain text', e);
    failed = true;
    show();
  };
  const inner = md.stream(box, fail);
  return {
    update(text) {
      latest = asText(text);
      if (failed) return show();
      try {
        inner.update(text);
      } catch (e) {
        fail(e);
      }
    },
    done() {
      if (failed) return show();
      try {
        inner.done();
      } catch (e) {
        fail(e);
      }
    },
  };
}
