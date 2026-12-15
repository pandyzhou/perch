// The SSE line rules of the chat runner. Ported from `sseParser` in static/runners.js (the openai-chat runner), line
// for line: chunks split anywhere, LF or CR LF, `:` lines are comments, several `data:` lines of one event join with
// LF, a blank line dispatches. Nothing is dispatched for an event that has no `data:` line, and an event still open
// when the text ends (no blank line after it) is never dispatched.

/** What the parser tells: the event's name (`message` when it has none) and its data lines joined with LF. */
export type SseHandler = (name: string, data: string) => void;

/** Returns push(text); `onEvent(name, data)` is called for every event the text completes. */
export function sseParser(onEvent: SseHandler): (chunk: string) => void {
  let buf = '';
  let event = '';
  let data: string[] = [];
  const line = (l: string): void => {
    if (l === '') {
      if (data.length) onEvent(event || 'message', data.join('\n'));
      event = '';
      data = [];
      return;
    }
    if (l[0] === ':') return;
    const i = l.indexOf(':');
    const field = i < 0 ? l : l.slice(0, i);
    let value = i < 0 ? '' : l.slice(i + 1);
    if (value[0] === ' ') value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  };
  return (chunk: string): void => {
    buf += chunk;
    let i = buf.indexOf('\n');
    while (i >= 0) {
      let l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (l.endsWith('\r')) l = l.slice(0, -1);
      line(l);
      i = buf.indexOf('\n');
    }
  };
}
