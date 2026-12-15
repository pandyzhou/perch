import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { LEVEL_NAMES, boxPlaceholder } from '../../../lib/chatview';
import { cx } from '../../../lib/cx';
import { Button, Checkbox, Select } from '../../../ui';
import type { ChatController } from './controller';

const NO_VISION = '这个模型不能看图';
const coarse = (): boolean => {
  try { return window.matchMedia('(pointer: coarse)').matches; } catch { return false; }
};

/**
 * The composer (data-part="composer", static/chat.js: buildComposer, renderComposer, renderThinking, updateSendState): the box (it grows
 * with its text, up to 40 % of the window; its text is a draft kept per conversation), the pictures' buttons (F3c: they say the part has
 * not moved over), the thinking control that the model's abilities decide (a switch, or a select of levels, or nothing), 发送 / 停止 and
 * the hint line (why nothing can be sent). It is off, and says why, while the plugin does not run on the machine picked.
 */
export function Composer({ ctl, shown }: { ctl: ChatController; shown: boolean }) {
  const text = useStore(ctl.store, (s) => s.text);
  const spec = useStore(ctl.store, (s) => s.spec);
  const caps = useStore(ctl.store, (s) => s.caps);
  useStore(ctl.store, (s) => s.panelRev);
  useStore(ctl.store, (s) => s.machine);
  useStore(ctl.store, (s) => s.sending);
  useStore(ctl.store, (s) => s.streaming);
  useStore(ctl.store, (s) => s.convId);
  useStore(ctl.store, (s) => s.rev);
  useStore(ctl.store, (s) => s.newThinking);
  const box = useRef<HTMLTextAreaElement>(null);
  const ready = ctl.ready();
  const streaming = ctl.isStreaming();
  const hint = ctl.hint();
  const view = ctl.thinking();
  const noVision = caps.state === 'ok' && !!caps.data && caps.data.vision === false;

  useLayoutEffect(() => {
    ctl.ui.box = box.current;
    return () => { ctl.ui.box = null; };
  }, [ctl]);

  // the box grows with its text
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    b.style.height = 'auto';
    b.style.height = `${Math.min(b.scrollHeight + 2, Math.round(window.innerHeight * 0.4))}px`;
  }, [text, ready, shown]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.shiftKey || (coarse() && !mod)) return; // a new line
    e.preventDefault();
    ctl.submit(true);
  };

  const send = ctl.canSendNow();
  return (
    <div
      data-part="composer"
      className={cx(
        'chat-composer grid gap-2 px-3 py-2.5 border-t-3 border-ink max-[759px]:px-2.5 max-[759px]:pt-2 max-[759px]:pb-[calc(8px+env(safe-area-inset-bottom))]',
        ready ? 'bg-card' : 'off bg-paper',
      )}
    >
      {/* F3c: the pictures to send */}
      <div data-slot="attach" hidden className="chat-attach flex flex-wrap gap-2 items-start" />
      <textarea
        ref={box}
        rows={1}
        autoComplete="off"
        spellCheck={false}
        data-part="box"
        aria-label="消息"
        disabled={!ready}
        placeholder={boxPlaceholder(spec, coarse())}
        value={text}
        onChange={(e) => ctl.setText(e.target.value)}
        onKeyDown={onKeyDown}
        className={cx(
          'chat-box block w-full min-h-[42px] max-h-[40vh] resize-none overflow-y-auto font-sans text-[14px] font-bold leading-normal px-3 py-2',
          'text-ink bg-card border-4 border-ink rounded-none transition-[border-color,box-shadow] duration-150',
          'focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]',
          'disabled:bg-paper disabled:text-faint disabled:cursor-not-allowed',
        )}
      />
      <div className="chat-tools flex items-center gap-2.5 flex-wrap">
        {/* F3c: 图片, 从素材库选 */}
        <div data-slot="tools" className="chat-tools-left flex items-center gap-2 flex-wrap mr-auto">
          <Button small ghost data-act="pic-add" disabled={noVision} title={noVision ? NO_VISION : ''} onClick={() => ctl.notMoved()}>图片</Button>
          <Button small ghost data-act="pic-lib" disabled={noVision} title={noVision ? NO_VISION : ''} onClick={() => ctl.notMoved()}>从素材库选</Button>
        </div>
        <div data-part="thinking" className="chat-thinking flex items-center">
          {view.kind === 'levels' && (
            <label className="chat-level inline-flex items-center gap-1.5 m-0 text-[13px] tracking-[.06em] uppercase cursor-pointer whitespace-nowrap">
              思考
              <Select
                data-part="level"
                value={view.value}
                onChange={(e) => ctl.setThinking(e.target.value)}
                className="w-auto! py-[3px]! pl-2! pr-7! border-3! text-[13px]! mt-1.5 normal-case tracking-normal"
              >
                {view.levels.map((l) => <option key={l} value={l}>{LEVEL_NAMES[l] || l}</option>)}
              </Select>
            </label>
          )}
          {view.kind === 'switch' && (
            <label className="chat-switch inline-flex items-center gap-1.5 m-0 text-[13px] tracking-[.06em] uppercase cursor-pointer whitespace-nowrap">
              <Checkbox data-part="switch" checked={view.on} onChange={(e) => ctl.setThinking(e.target.checked)} className="m-0!" />
              <span>思考</span>
            </label>
          )}
        </div>
        <button
          type="button"
          data-act="send"
          data-mode={streaming ? 'stop' : 'send'}
          disabled={streaming ? false : !send.ok}
          onClick={() => ctl.submit()}
          className={cx(
            'chat-send min-w-[88px] px-[18px] py-2 text-[14px] font-bold leading-[1.2] tracking-[.06em] border-4 border-ink rounded-none cursor-pointer',
            'shadow-hard-sm transition-[background-color,color,box-shadow,translate] duration-150',
            'enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-[6px_6px_0_var(--shadow-ink)]',
            'enabled:active:translate-x-1 enabled:active:translate-y-1 enabled:active:shadow-none',
            'disabled:cursor-not-allowed disabled:text-faint disabled:shadow-none',
            'disabled:[background:repeating-linear-gradient(45deg,var(--stripe-a)_0_6px,var(--stripe-b)_6px_12px)]',
            streaming ? 'danger bg-grape text-on-strong enabled:hover:bg-coral! enabled:hover:text-on-strong!' : 'primary bg-coral text-on-strong',
          )}
        >
          {streaming ? '停止' : '发送'}
        </button>
      </div>
      <div data-part="hint" hidden={!hint} className="chat-hint text-[12px] text-muted [overflow-wrap:anywhere] empty:hidden">{hint}</div>
    </div>
  );
}
