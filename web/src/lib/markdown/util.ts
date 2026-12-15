// Shared pieces of the Markdown renderer: the limits, DOM node makers and the link check.
// Ported from static/markdown.js (the constants and the first sections, "links"), behaviour unchanged.
// Model output is untrusted, so everything in this folder builds DOM nodes: no innerHTML, no HTML strings,
// no eval, no dangerouslySetInnerHTML.

export const MAX_TEXT = 400000; // longer text is shown as plain text
export const MAX_HL = 200000; // longer code is not highlighted
export const MAX_DEPTH = 14; // nesting of quotes and lists; deeper lines show as text
const OK_PROTOCOLS: Record<string, number | undefined> = { 'http:': 1, 'https:': 1, 'mailto:': 1 };

/** The old `mk`: an element with an optional class and an optional text. */
export function mk<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string | null,
  text?: string | null,
): HTMLElementTagNameMap[K] {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (text != null) x.textContent = text;
  return x;
}

export const txt = (s: string): Text => document.createTextNode(s);

/** Leading white space of a line, in characters (the old `indentOf`). */
export const indentOf = (l: string): number => l.length - l.trimStart().length;

// ---------------------------------------------------------------- links

/** The href to use for a raw url, or null when it is not an allowed address. */
export function safeUrl(raw: string): string | null {
  if (!raw || raw.length > 4000) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  return OK_PROTOCOLS[u.protocol] ? u.href : null;
}

export function makeLink(href: string, title?: string): HTMLAnchorElement {
  const a = mk('a');
  a.setAttribute('href', href);
  if (title) a.setAttribute('title', title);
  a.setAttribute('target', '_blank');
  a.setAttribute('rel', 'noopener noreferrer nofollow');
  return a;
}
