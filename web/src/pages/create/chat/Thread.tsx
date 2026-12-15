import { useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { activeOf } from '../../../lib/chatview';
import { Button } from '../../../ui';
import { AssistantMessage } from './AssistantMessage';
import { Chips } from './Chips';
import type { ChatController } from './controller';
import { Drawer } from './Drawer';
import { picDropProps } from './PicTools';
import { UserMessage } from './UserMessage';

/** The empty state: the title, and the presets as chips in `data-slot="chips"` (empty without presets). */
function Empty({ ctl }: { ctl: ChatController }) {
  return (
    <div data-part="empty" className="chat-empty grid justify-items-center gap-3.5 pt-[12vh] px-3 text-center">
      <div className="chat-empty-title text-[22px] font-black">开始一个新对话</div>
      <Chips ctl={ctl} />
    </div>
  );
}

/** To the end of the thread; where it ended is what a move upwards is told from. */
function scrollEnd(ctl: ChatController, t: HTMLElement): void {
  t.scrollTop = t.scrollHeight;
  ctl.scroll.lastTop = t.scrollTop;
}

/**
 * The thread (static/chat.js: buildConv's thread, renderThread, scrollEnd, updateLatest): the messages of the conversation, or the empty
 * state; it follows the newest text while the reader is at its end, stops following when the reader scrolls up (then 「↓ 最新」 shows
 * while an answer runs), and keeps its scroll while the page is hidden. The controller says where to scroll after a drawing (`takeScroll`).
 * All the messages are drawn again when `epoch` changes (the old renderThread), a single answer when the controller calls `paintMessage`.
 */
export function Thread({ ctl, shown }: { ctl: ChatController; shown: boolean }) {
  const conv = useStore(ctl.store, (s) => s.conv);
  const epoch = useStore(ctl.store, (s) => s.epoch);
  const latest = useStore(ctl.store, (s) => s.latest);
  const scrollSeq = useStore(ctl.store, (s) => s.scrollSeq);
  useStore(ctl.store, (s) => s.rev);
  const thread = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    ctl.ui.thread = thread.current;
    return () => { ctl.ui.thread = null; };
  }, [ctl]);

  // a drawing the controller asked a scroll for (a conversation opened: to its end; the same one read again: where it was)
  useLayoutEffect(() => {
    const r = ctl.takeScroll();
    const t = thread.current;
    if (!r || !t) return;
    if (r === 'end') {
      ctl.scroll.stick = true;
      scrollEnd(ctl, t);
    } else {
      t.scrollTop = r.top;
      ctl.scroll.lastTop = t.scrollTop;
    }
    ctl.updateLatest();
  }, [ctl, scrollSeq]);

  // a hidden page loses its scroll in the browser: it is put back when the page shows again
  useLayoutEffect(() => {
    const t = thread.current;
    if (!shown || !t) return;
    if (ctl.scroll.stick) scrollEnd(ctl, t);
    else t.scrollTop = ctl.scroll.lastTop;
  }, [ctl, shown]);

  // growth of the content follows the end; a move upwards that its scroll event has not reported yet stops the following
  useEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(() => {
      const t = thread.current;
      if (!t || t.clientHeight === 0) return; // hidden
      if (t.scrollTop < ctl.scroll.lastTop - 2) {
        ctl.scroll.stick = false;
        ctl.scroll.lastTop = t.scrollTop;
        ctl.updateLatest();
        return;
      }
      if (ctl.scroll.stick) scrollEnd(ctl, t);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ctl]);

  const onScroll = (): void => {
    const t = thread.current;
    if (!t || t.clientHeight === 0) return;
    // reaching the bottom follows again; only a move upwards (not growth of the content) stops following
    if (t.scrollHeight - t.scrollTop - t.clientHeight < 48) ctl.scroll.stick = true;
    else if (t.scrollTop < ctl.scroll.lastTop) ctl.scroll.stick = false;
    ctl.scroll.lastTop = t.scrollTop;
    ctl.updateLatest();
  };

  const messages = conv ? conv.messages : [];
  return (
    <div className="chat-thread-wrap relative flex-1 min-h-0">
      <div
        ref={thread}
        data-part="thread"
        role="log"
        onScroll={onScroll}
        {...picDropProps(ctl)}
        className="chat-thread absolute inset-0 overflow-y-auto overscroll-contain px-[18px] pt-4 pb-5 max-[759px]:px-2.5 max-[759px]:pt-3 max-[759px]:pb-4"
      >
        <div ref={inner} className="chat-thread-inner flex flex-col gap-[18px] max-w-[860px] mx-auto min-w-0">
          {!messages.length ? (
            <Empty key={`empty:${epoch}`} ctl={ctl} />
          ) : (
            messages.map((m) => {
              if (m.role === 'user') return <UserMessage key={`${epoch}:${m.id}`} ctl={ctl} msg={m} />;
              if (m.role === 'assistant' && activeOf(m)) return <AssistantMessage key={`${epoch}:${m.id}`} ctl={ctl} msg={m} />;
              return null;
            })
          )}
        </div>
      </div>
      <Button
        small
        data-act="latest"
        hidden={!latest}
        onClick={() => {
          ctl.scroll.stick = true;
          if (thread.current) scrollEnd(ctl, thread.current);
          ctl.updateLatest();
        }}
        className="chat-latest absolute inset-x-0 mx-auto w-fit bottom-3.5 bg-blue! enabled:hover:bg-honey! text-on-accent z-3"
      >
        ↓ 最新
      </Button>
      <Drawer ctl={ctl} />
    </div>
  );
}
