import { useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import type { AssistantMessage as AsstMsg, ChatVariant } from '../../../api/types/chat';
import { activeOf, factsLine, factsTitle, splitThink, thinkTitle, type Timing } from '../../../lib/chatview';
import { cx } from '../../../lib/cx';
import { Md, type MdStream } from '../../../lib/markdown';
import { renderSafe, streamSafe } from '../../../lib/safeMarkdown';
import { Button } from '../../../ui';
import type { ChatController } from './controller';
import { FootActions } from './MsgActions';

/** When thinking started and ended in this page, per version (static/chat.js: timingOf): kept while the version object lives. */
const timings = new WeakMap<ChatVariant, Timing>();
function timingOf(v: ChatVariant): Timing {
  let t = timings.get(v);
  if (!t) {
    t = { t0: 0, t1: 0 };
    timings.set(v, t);
  }
  return t;
}

/** What is drawn into the answer's two Markdown boxes so far (the old `view`): the streams, and the text last put in. */
interface Drawn {
  md: MdStream | null;
  mdThink: MdStream | null;
  lastContent: string | null;
  lastReason: string | null;
  mdDone: boolean;
  thinkDone: boolean;
  /** The version drawn (`active`): another one (a switch of versions) starts the boxes over, as the old page's new view did. */
  active: number | null;
}

/**
 * An answer (static/chat.js: renderAssistantMsg, paintAssistant, renderNotes, renderFooter): the thinking block, the Markdown body, the
 * notes (stopped, error with 重试, interrupted, length) and the footer's facts.
 *
 * It draws itself again, and only itself, when the controller says so: `ctl.paintMessage(id)` (what the old `paintAssistant(view, msg)`
 * was for, called for every batch of text of a running answer; the next batch's streaming calls it). It reads its message from the
 * conversation at each drawing, so the text that arrives is in the message object, not in a prop. The Markdown goes into the boxes
 * below with `Md.render` / `Md.stream` (through `renderSafe` / `streamSafe`: a box whose drawing throws shows plain text), never as HTML: the boxes have no React children, so React leaves what is drawn there alone.
 */
export function AssistantMessage({ ctl, msg: given }: { ctl: ChatController; msg: AsstMsg }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const root = useRef<HTMLDivElement>(null);
  const think = useRef<HTMLDetailsElement>(null);
  const tbody = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const drawn = useRef<Drawn>({ md: null, mdThink: null, lastContent: null, lastReason: null, mdDone: false, thinkDone: false, active: null });
  const mid = given.id;

  useEffect(() => {
    ctl.views.set(mid, redraw);
    return () => { if (ctl.views.get(mid) === redraw) ctl.views.delete(mid); };
  }, [ctl, mid]);

  const msg = (ctl.msgOf(mid) as AsstMsg | null) ?? given;
  const v = activeOf(msg);
  const streaming = !!v && v.status === 'streaming';
  const parts = v ? splitThink(v, streaming) : { content: '', reasoning: '' };
  const tm = v ? timingOf(v) : { t0: 0, t1: 0 };
  if (v && streaming) {
    if (parts.reasoning && !tm.t0) tm.t0 = Date.now();
    if (parts.content.trim() && tm.t0 && !tm.t1) tm.t1 = Date.now();
  }
  const title = v ? thinkTitle(v, parts, streaming, tm) : { text: '', thinking: false, last: '' };

  // the Markdown: what changed since the last drawing goes into the boxes
  useLayoutEffect(() => {
    const d = drawn.current;
    const b = body.current;
    const tb = tbody.current;
    const det = think.current;
    if (!v || !b || !tb || !det) return;
    if (d.active !== null && d.active !== msg.active) {
      d.md = null;
      d.mdThink = null;
      d.lastContent = null;
      d.lastReason = null;
      d.mdDone = false;
      d.thinkDone = false;
      b.replaceChildren();
      tb.replaceChildren();
      det.open = false;
    }
    d.active = msg.active;
    if (parts.reasoning) {
      if (streaming || d.mdThink) {
        if (!d.mdThink) d.mdThink = streamSafe(Md, tb);
        if (parts.reasoning !== d.lastReason) { d.mdThink.update(parts.reasoning); d.lastReason = parts.reasoning; }
        if (!streaming && !d.thinkDone) { d.mdThink.done(); d.thinkDone = true; }
      } else if (det.open && d.lastReason !== parts.reasoning) {
        tb.replaceChildren(renderSafe(Md, parts.reasoning));
        d.lastReason = parts.reasoning;
      }
    }
    if (streaming || d.md) {
      if (!d.md) d.md = streamSafe(Md, b);
      if (parts.content !== d.lastContent) { d.md.update(parts.content); d.lastContent = parts.content; }
      if (!streaming && !d.mdDone) { d.md.done(); d.mdDone = true; }
    } else if (parts.content !== d.lastContent) {
      b.replaceChildren(renderSafe(Md, parts.content));
      d.lastContent = parts.content;
    }
  });

  if (!v) return null;
  const note = (text: string, kind: string, retry?: boolean) => (
    <div
      key={kind}
      data-note={kind}
      className={cx(
        'chat-note flex flex-wrap items-center gap-2.5 px-2.5 py-1.5 text-[13px] border-2 border-ink w-fit max-w-full',
        kind,
        kind === 'error' ? 'bg-tint-red text-error-text' : kind === 'info' ? 'bg-paper' : 'bg-warn-wash',
      )}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
      {retry && (
        <Button small ghost data-act="retry" className="chat-retry" onClick={() => { void ctl.regenerate(msg); }}>重试</Button>
      )}
    </div>
  );
  const notes = [];
  if (v.status === 'stopped') notes.push(note('已停止', 'stopped'));
  else if (v.status === 'interrupted') notes.push(note('面板重启过，回答没有完成', 'interrupted'));
  else if (v.status === 'error') notes.push(note(`出错了：${v.error || ''}`, 'error', true));
  if (v.finish === 'length' && v.status === 'done') notes.push(note('到了长度上限，回答被截断了', 'length'));
  const facts = !streaming ? factsLine(v, splitThink(v, false).content) : '';
  const factsHover = !streaming ? factsTitle(v) : '';

  return (
    <div
      ref={root}
      data-id={mid}
      data-role="assistant"
      data-status={v.status}
      className={cx('chat-msg chat-asst min-w-0 flex flex-col gap-2', streaming && 'streaming')}
    >
      <details
        ref={think}
        data-part="think"
        hidden={!parts.reasoning}
        onToggle={() => redraw()}
        className="chat-think group/think border-l-4 border-ink bg-paper text-muted text-[13px] min-w-0"
      >
        <summary
          className={cx(
            'flex gap-2.5 items-baseline px-2.5 py-1.5 cursor-pointer list-none min-w-0 [&::-webkit-details-marker]:hidden',
            "before:content-['▸'] before:flex-none before:transition-transform before:duration-150 group-open/think:before:rotate-90",
          )}
        >
          <span data-part="think-title" className="chat-think-title flex-none text-ink">{title.text}</span>
          <span data-part="think-last" className="chat-think-last flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-semibold group-open/think:hidden">{title.last}</span>
        </summary>
        <div ref={tbody} data-part="think-body" className="chat-think-body chat-md px-3 pt-0.5 pb-2.5 max-h-[360px] max-[759px]:max-h-[240px] overflow-y-auto font-semibold" />
      </details>
      <div ref={body} data-part="body" className={cx('chat-body chat-md [overflow-wrap:anywhere] leading-[1.65] empty:hidden', streaming && 'streaming')} />
      <div data-part="notes" className="chat-notes empty:hidden">{notes}</div>
      <div className="chat-foot-wrap empty:hidden">
        {!streaming && (
          <div data-part="foot" className="chat-foot flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 min-h-6 text-[12px] text-muted">
            <FootActions ctl={ctl} msg={msg} variant={v} />
            <div data-part="facts" className="chat-facts ml-auto cursor-default" title={factsHover || undefined}>{facts}</div>
          </div>
        )}
      </div>
    </div>
  );
}
