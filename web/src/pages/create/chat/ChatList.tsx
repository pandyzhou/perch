import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { NEW_TITLE, groupOf, rowTime } from '../../../lib/chatview';
import { cx } from '../../../lib/cx';
import { Button, Input } from '../../../ui';
import type { ConversationSummary } from '../../../api/types';
import type { ChatController } from './controller';
import { openMenu } from './menuState';
import { ibtnSize, plainCore } from './styles';

/** The title being typed in a row or in the header: Enter keeps it, Escape or leaving the box drops it (static/chat.js: renameInput). */
export function RenameInput({ ctl, head }: { ctl: ChatController; head?: boolean }) {
  const value = useStore(ctl.store, (s) => (s.rename ? s.rename.value : ''));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      if (ref.current?.isConnected) {
        ref.current.focus();
        ref.current.select();
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); void ctl.commitRename(); }
    else if (e.key === 'Escape') { e.preventDefault(); ctl.cancelRename(); }
  };
  return (
    <Input
      ref={ref}
      type="text"
      maxLength={80}
      value={value}
      data-part="rename"
      onChange={(e) => ctl.setRenameValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={onKeyDown}
      onBlur={() => {
        const r = ctl.store.getState().rename;
        if (!r || r.committing) return;
        // a moment later: pressing Enter blurs the box too, once the rename is under way it stays
        setTimeout(() => {
          // a page that is hidden (another sub-page, another tab) loses the focus too: the title stays as it is
          if (!ref.current || !ref.current.getClientRects().length) return;
          const now = ctl.store.getState().rename;
          if (now && now.id === r.id && now.where === r.where && !now.committing) ctl.cancelRename();
        }, 120);
      }}
      className={cx('chat-rename min-w-0 w-full px-1.5! py-0.5! border-3!', head ? 'text-[16px]!' : 'text-[14px]!')}
    />
  );
}

function Row({ ctl, it }: { ctl: ChatController; it: ConversationSummary }) {
  const active = useStore(ctl.store, (s) => it.id === s.convId);
  const renaming = useStore(ctl.store, (s) => !!s.rename && s.rename.where === 'list' && s.rename.id === it.id);
  const running = useStore(ctl.store, (s) => !!it.gen || s.streaming.includes(it.id));
  const open = (): void => { void ctl.openConversation(it.id); };
  return (
    <div
      data-part="item"
      data-id={it.id}
      tabIndex={0}
      role="button"
      title={it.model || undefined}
      onClick={() => {
        const r = ctl.store.getState().rename;
        if (!r || r.id !== it.id) open();
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); }
      }}
      className={cx(
        'chat-item group/item relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-1 items-center mx-1.5 mb-1 py-[7px] pr-2 pl-3 border-l-6 cursor-pointer focus-visible:outline-offset-[-3px]',
        active ? 'active bg-honey text-on-accent border-l-ink [--muted:var(--on-accent-muted)]' : 'border-l-transparent hover:bg-wash',
      )}
    >
      <div className="chat-item-main min-w-0">
        {renaming ? <RenameInput ctl={ctl} /> : <div data-part="item-title" className="chat-item-title overflow-hidden text-ellipsis whitespace-nowrap text-[14px]">{it.title || NEW_TITLE}</div>}
        <div data-part="item-preview" className="chat-item-sub overflow-hidden text-ellipsis whitespace-nowrap text-[12px] text-muted">{it.preview || ' '}</div>
      </div>
      <div className="chat-item-side flex items-center gap-1.5 text-[11px] text-muted group-hover/item:invisible group-focus-within/item:invisible max-[759px]:mr-8 max-[759px]:group-hover/item:visible max-[759px]:group-focus-within/item:visible">
        {running && <span title="正在回答" data-part="dot" className="chat-dot w-2.5 h-2.5 rounded-full bg-coral border-2 border-ink animate-[chat-pulse_1.1s_ease-in-out_infinite]" />}
        <span data-part="item-time" className="chat-item-time">{rowTime(it.updated)}</span>
      </div>
      <button
        type="button"
        title="更多"
        aria-label="更多"
        data-act="row-menu"
        onClick={(e) => {
          e.stopPropagation();
          openMenu(ctl.id, e.currentTarget, [
            { label: '改名', act: 'rename', run: () => ctl.startRename('list', it.id, it.title) },
            { label: '导出', act: 'export', run: () => ctl.downloadExport(it.id) },
            { label: '删除', act: 'delete', danger: true, run: () => { void ctl.deleteConversation(it.id, it.title); } },
          ]);
        }}
        className={cx(
          'chat-plain chat-ibtn', plainCore, ibtnSize,
          'absolute right-1 top-1/2 -translate-y-1/2 bg-card border-2 border-ink hidden group-hover/item:block group-focus-within/item:block max-[759px]:block',
          active && 'enabled:hover:bg-coral! enabled:hover:text-on-strong!',
        )}
      >
        ⋯
      </button>
    </div>
  );
}

/** The conversation list (data-part="list"): 新对话, the search, the rows under their day, 加载更多 (static/chat.js: buildList, renderList). */
export function ChatList({ ctl }: { ctl: ChatController }) {
  const list = useStore(ctl.store, (s) => s.list);
  const listOpen = useStore(ctl.store, (s) => s.listOpen);
  // the group headings come between the rows
  let group = '';
  const nodes = list.items.flatMap((it) => {
    const g = groupOf(it.updated);
    const out = [];
    if (g !== group) {
      group = g;
      out.push(<div key={`g:${g}`} data-part="group" className="chat-group px-3 pt-2.5 pb-1 text-[12px] tracking-[.06em] text-muted">{g}</div>);
    }
    out.push(<Row key={it.id} ctl={ctl} it={it} />);
    return out;
  });
  return (
    <div
      data-part="list"
      className={cx(
        'chat-list flex flex-col min-w-0 min-h-0 bg-paper border-r-3 border-ink',
        'max-[759px]:absolute max-[759px]:z-30 max-[759px]:left-0 max-[759px]:top-0 max-[759px]:bottom-0 max-[759px]:w-[min(86%,320px)] max-[759px]:shadow-hard',
        listOpen
          ? 'max-[759px]:translate-x-0 max-[759px]:visible max-[759px]:[transition:transform_.2s_ease,visibility_0s]'
          : 'max-[759px]:-translate-x-[104%] max-[759px]:invisible max-[759px]:[transition:transform_.2s_ease,visibility_0s_linear_.2s]',
      )}
    >
      <div className="chat-list-top grid gap-2 p-2.5 border-b-3 border-ink">
        <Button
          small
          variant="primary"
          data-act="new"
          className="chat-new w-full"
          onClick={() => { ctl.newConversation(); ctl.toggleDrawer(false); }}
        >
          + 新对话
        </Button>
        <Input
          type="search"
          autoComplete="off"
          placeholder="搜索对话…"
          aria-label="搜索对话"
          data-part="search"
          onChange={(e) => ctl.setQuery(e.target.value)}
          className="chat-search px-2.5! py-[5px]! text-[13px]! border-3!"
        />
      </div>
      <div data-part="items" className="chat-items flex-1 min-h-0 overflow-y-auto overscroll-contain pb-1.5">
        {!list.items.length && (
          <div data-part="list-empty" className="chat-list-empty px-3 py-5 text-center text-muted">{!list.loaded ? '加载中…' : list.q ? '没有匹配的对话' : '还没有对话'}</div>
        )}
        {nodes}
      </div>
      <Button small ghost data-act="more" hidden={list.items.length >= list.total} className="chat-more-btn mx-2.5 mt-1 mb-2.5" onClick={() => ctl.loadMore()}>
        加载更多
      </Button>
    </div>
  );
}
