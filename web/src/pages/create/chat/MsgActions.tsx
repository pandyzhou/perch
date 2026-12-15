import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { AssistantMessage, ChatVariant, UserMessage } from '../../../api/types/chat';
import { editBoxHeight, footerView, type EditView } from '../../../lib/chatactions';
import { copyText } from '../../../lib/clipboard';
import { cx } from '../../../lib/cx';
import { Button } from '../../../ui';
import type { ChatController } from './controller';
import { plain } from './styles';

/** `abtn` of the old page (`.chat-plain.chat-act`): the small muted word under a message; it stops the click from going further. */
export function ActBtn({ act, onClick, children }: { act: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      data-act={act}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={cx(
        'chat-plain chat-act', plain, 'text-[12px] leading-[1.2] px-2 py-[3px] text-muted! enabled:hover:text-on-accent!',
        // a touch screen has no hover and needs room for a finger: the old sheet's `@media (hover: none), (pointer: coarse)` (the classes are written out: Tailwind reads the source)
        '[@media(hover:none),(pointer:coarse)]:px-2.5 [@media(hover:none),(pointer:coarse)]:py-1.5',
      )}
    >
      {children}
    </button>
  );
}

/** `.chat-variants .chat-ibtn`: one of the two arrows (24 px, 16 px symbol, 35 % when it cannot be pressed). */
function Arrow({ act, title, disabled, onClick, children }: { act: string; title: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      data-act={act}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={cx('chat-plain chat-ibtn', plain, 'min-w-6 h-6 px-1.5 text-[16px] leading-none disabled:opacity-35 disabled:cursor-default!')}
    >
      {children}
    </button>
  );
}

/** The footer's buttons of an answer (data-slot="actions"): the versions ‹ 2 / 3 ›, 复制 (when there is text), 重新生成. */
export function FootActions({ ctl, msg, variant }: { ctl: ChatController; msg: AssistantMessage; variant: ChatVariant }) {
  const view = footerView(msg, variant);
  const sw = view.switcher;
  return (
    <div data-slot="actions" className="chat-foot-actions flex flex-wrap gap-1.5 items-center empty:hidden">
      {sw && (
        <div data-part="variants" className="chat-variants inline-flex items-center gap-0 text-ink">
          <Arrow act="variant-prev" title="上一个版本" disabled={!sw.prev} onClick={() => { void ctl.switchVariant(msg.id, msg.active - 1); }}>‹</Arrow>
          <span data-part="variant-n" className="chat-variant-n px-1 text-[12px] font-bold text-ink whitespace-nowrap">{sw.label}</span>
          <Arrow act="variant-next" title="下一个版本" disabled={!sw.next} onClick={() => { void ctl.switchVariant(msg.id, msg.active + 1); }}>›</Arrow>
        </div>
      )}
      {view.copy && <ActBtn act="copy" onClick={() => { void copyText(view.copy); }}>复制</ActBtn>}
      <ActBtn act="regen" onClick={() => { void ctl.regenerate(msg); }}>重新生成</ActBtn>
    </div>
  );
}

/** The buttons under a user message (data-slot="user-actions"): 复制 (when there is text), 编辑, 删除. They show on hover or focus, always on a touch screen. */
export function UserActions({ ctl, msg }: { ctl: ChatController; msg: UserMessage }) {
  return (
    <div
      data-slot="user-actions"
      className={cx(
        'chat-user-actions flex gap-1.5 min-h-0 empty:hidden opacity-0 transition-opacity duration-[120ms]',
        'group-hover/user:opacity-100 group-focus-within/user:opacity-100', '[@media(hover:none),(pointer:coarse)]:opacity-100',
      )}
    >
      {msg.text ? <ActBtn act="copy" onClick={() => { void copyText(msg.text); }}>复制</ActBtn> : null}
      <ActBtn act="edit" onClick={() => ctl.startEdit(msg)}>编辑</ActBtn>
      <ActBtn act="delete" onClick={() => { void ctl.removeUserMsg(msg.id); }}>删除</ActBtn>
    </div>
  );
}

/**
 * The form that takes the place of a user message while it is edited (static/chat.js: startEdit): a text box with the text, the pictures
 * that stay (each with ×), 保存并重新发送 and 取消. The text and the pictures are `editing` of the controller's state, so the form and
 * what was typed are still there when the page is left and come back. Escape cancels, Ctrl+Enter (or Cmd+Enter) saves.
 */
export function EditForm({ ctl, edit }: { ctl: ChatController; edit: EditView }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const grow = (): void => {
    const t = ta.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${editBoxHeight(t.scrollHeight, window.innerHeight)}px`;
  };
  // the box grows with its text; the focus goes into it with the cursor at the end (the form is made once per edit: the page keeps it)
  useLayoutEffect(grow, [edit.text]);
  useEffect(() => {
    const t = ta.current;
    if (!t) return;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      ctl.cancelEdit();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!edit.busy) void ctl.saveEdit(); // the button is off while it works: its click did nothing
    }
  };
  return (
    <div data-part="edit" className="chat-edit w-[min(100%,640px)] self-end flex flex-col gap-2 p-2.5 bg-card border-3 border-ink shadow-hard-sm">
      <textarea
        ref={ta}
        rows={2}
        aria-label="编辑消息"
        data-part="edit-box"
        value={edit.text}
        onChange={(e) => ctl.setEditText(e.target.value)}
        onKeyDown={onKeyDown}
        className={cx(
          'chat-edit-box block w-full min-h-14 resize-none leading-normal px-2.5 py-2 text-ink bg-paper border-2 border-ink rounded-none',
          'transition-[border-color,box-shadow] duration-150 focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]',
        )}
      />
      <div data-part="edit-thumbs" hidden={!edit.keep.length} className="chat-thumbs chat-edit-thumbs flex flex-wrap gap-2">
        {edit.keep.map((im, i) => (
          <div key={`${im.file}:${i}`} data-part="thumb" className="chat-thumb relative w-24 h-24 border-3 border-ink bg-card cursor-default overflow-visible">
            <img src={ctl.runner.fileUrl(im.file, 'thumb')} alt={im.name || ''} className="absolute inset-0 block w-full h-full object-cover" />
            <button
              type="button"
              title="去掉这张图片"
              aria-label="去掉这张图片"
              data-act="edit-remove-image"
              onClick={(e) => { e.stopPropagation(); ctl.removeEditImage(i); }}
              className={cx(
                'chat-thumb-x absolute -top-[9px] -right-[9px] z-1 w-6 h-6 p-0 inline-flex items-center justify-center',
                'font-black text-[16px] leading-none tracking-[.06em] text-on-strong bg-coral border-2 border-ink rounded-none shadow-none cursor-pointer',
                'transition-[background-color,color] duration-150 hover:bg-grape hover:text-on-accent enabled:active:translate-x-1.5 enabled:active:translate-y-1.5',
              )}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <div className="chat-edit-actions flex flex-wrap gap-2 justify-end">
        <Button small data-act="edit-save" disabled={edit.busy} onClick={() => { void ctl.saveEdit(); }}>保存并重新发送</Button>
        <Button small ghost data-act="edit-cancel" disabled={edit.busy} onClick={() => ctl.cancelEdit()}>取消</Button>
      </div>
    </div>
  );
}

/** The form of the user message `msg` when it is the one being edited, else null (a hook: read it where the message is drawn). */
export function useEditOf(ctl: ChatController, mid: string): EditView | null {
  return useStore(ctl.store, (s) => (s.editing && s.editing.mid === mid ? s.editing : null));
}
