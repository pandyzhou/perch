import { useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { presetOn } from '../../../lib/chatextras';
import { cx } from '../../../lib/cx';
import { Button } from '../../../ui';
import type { ChatController } from './controller';
import { openMenu } from './menuState';
import { ibtnSize, plain } from './styles';

/** The words of the presets' empty list. */
const NO_PRESETS = '还没有预设：写好系统提示词，点「存为预设」。';

/**
 * The system prompt panel's content (static/chat.js: buildSystemPanel, renderPresetList): the note, the box (8 rows), 存为预设, and the
 * presets, each of which a click puts into the box; its ⋯ renames it, overwrites it with the box, or deletes it. The box is not touched
 * while it has the focus when the prompt changes elsewhere (a reload of the conversation); taking a preset does put its text in.
 */
export function SystemPanel({ ctl }: { ctl: ChatController }) {
  const ex = ctl.extras;
  useStore(ctl.store, (s) => s.conv);
  useStore(ctl.store, (s) => s.newSystem);
  useStore(ex.store, (s) => s.rev);
  const boxSeq = useStore(ex.store, (s) => s.boxSeq);
  const presets = useStore(ex.store, (s) => s.presets);
  const sys = ex.sysOf();
  const box = useRef<HTMLTextAreaElement>(null);
  const seen = useRef(boxSeq);

  useLayoutEffect(() => {
    const ta = box.current;
    if (!ta) return;
    const forced = seen.current !== boxSeq;
    seen.current = boxSeq;
    if (ta.value !== sys && (forced || document.activeElement !== ta)) ta.value = sys;
  });

  return (
    <>
      <p data-part="drawer-note" className="chat-drawer-note muted small m-0 text-[12px] font-bold text-muted">系统提示词只对这个对话有效；改了以后，下一条消息就用新的。</p>
      <textarea
        ref={box}
        rows={8}
        maxLength={20000}
        spellCheck={false}
        data-part="system-box"
        aria-label="系统提示词"
        placeholder="给模型的背景和要求，比如：你是一个耐心的助手。"
        defaultValue={sys}
        onChange={(e) => ex.setSystem(e.target.value)}
        className={cx(
          'chat-sys block w-full min-h-[120px] resize-y font-sans text-[14px] font-bold leading-normal px-3 py-2',
          'text-ink bg-card border-4 border-ink rounded-none transition-[border-color,box-shadow] duration-150',
          'focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]',
        )}
      />
      <div className="chat-drawer-row flex flex-wrap gap-2">
        <Button small data-act="preset-save" onClick={() => { void ex.savePreset(); }}>存为预设</Button>
      </div>
      <div className="chat-drawer-sub text-[12px] tracking-[.06em] text-muted">预设</div>
      <div data-part="presets" className="chat-presets grid gap-1.5">
        {!presets.items.length ? (
          <div data-part="presets-empty" className="chat-preset-empty muted small text-[12px] font-bold text-muted">{presets.loaded ? NO_PRESETS : '加载中…'}</div>
        ) : presets.items.map((pr) => (
          <div key={pr.id} data-part="preset" data-id={pr.id} className="chat-preset flex items-center border-3 border-ink bg-card min-w-0">
            <button
              type="button"
              title={pr.system}
              data-id={pr.id}
              data-act="preset-apply"
              data-on={presetOn(pr, sys) ? 'true' : 'false'}
              onClick={() => ex.applyPreset(pr)}
              className={cx(
                'chat-plain chat-preset-use', plain, 'flex-1 min-w-0 text-left overflow-hidden text-ellipsis whitespace-nowrap text-[13px] leading-[1.2] px-2.5 py-[7px]',
                'data-[on=true]:bg-honey data-[on=true]:text-on-accent',
              )}
            >
              {pr.name}
            </button>
            <button
              type="button"
              title="更多"
              aria-label="更多"
              data-act="preset-menu"
              onClick={(e) => {
                e.stopPropagation();
                openMenu(ctl.id, e.currentTarget, [
                  { label: '改名', act: 'preset-rename', run: () => { void ex.renamePreset(pr); } },
                  { label: '用现在的内容覆盖', act: 'preset-overwrite', run: () => { void ex.overwritePreset(pr); } },
                  { label: '删除', act: 'preset-delete', danger: true, run: () => { void ex.deletePreset(pr); } },
                ]);
              }}
              className={cx('chat-plain chat-ibtn', plain, ibtnSize, 'flex-none mx-0.5')}
            >
              ⋯
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
