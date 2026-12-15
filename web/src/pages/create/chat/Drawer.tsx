import { useEffect, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { modeInputs } from '../../../lib/page';
import { cx } from '../../../lib/cx';
import type { ChatController } from './controller';
import { ParamsPanel } from './ParamsPanel';
import { ibtnSize, plain } from './styles';
import { SystemPanel } from './SystemPanel';

/**
 * The panel over the thread (data-part="drawer", static/chat.js: buildDrawer, closePanel, syncPanel) that holds the system prompt with its
 * presets or the parameters. The header's two buttons open and shut it, so do × and Escape inside it; shutting it saves what was changed.
 * It stays open when the conversation changes: its content is made again for the conversation shown (what is typed in it is not touched by
 * a reload of the same conversation). A plugin without parameters has no such panel.
 */
export function Drawer({ ctl }: { ctl: ChatController }) {
  const ex = ctl.extras;
  const open = useStore(ex.store, (s) => s.drawer);
  const spec = useStore(ctl.store, (s) => s.spec);
  const convId = useStore(ctl.store, (s) => s.convId);
  const params = modeInputs(spec, 'chat').length > 0;
  const kind = open === 'params' && !params ? '' : open;

  // a parameters panel whose plugin has no parameters any more is shut
  useEffect(() => { if (open === 'params' && !params) ex.dropPanel(); }, [ex, open, params]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // an Escape that closed a dropdown's list (it cancels the key) is that list's, not the panel's
    if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
      e.stopPropagation();
      ex.closePanel();
    }
  };

  return (
    <div
      data-part="drawer"
      hidden={!kind}
      onKeyDown={onKeyDown}
      className={cx(
        'chat-drawer absolute z-[6] top-0 right-0 bottom-0 w-[min(420px,100%)] flex flex-col min-h-0 bg-card border-l-3 border-ink shadow-hard',
        'max-[759px]:w-full max-[759px]:border-l-0',
      )}
    >
      {kind && (
        <>
          <div className="chat-drawer-head flex items-center justify-between gap-2 py-2 pr-2 pl-3.5 border-b-3 border-ink">
            <span data-part="drawer-title" className="chat-drawer-title text-[16px] font-black">{kind === 'system' ? '系统提示词' : '参数'}</span>
            <button
              type="button"
              title="关闭"
              aria-label="关闭"
              data-act="panel-close"
              onClick={(e) => { e.stopPropagation(); ex.closePanel(); }}
              className={cx('chat-plain chat-ibtn', plain, ibtnSize)}
            >
              ×
            </button>
          </div>
          <div
            data-part={kind}
            className="chat-drawer-body grid content-start gap-2.5 px-3.5 pt-3 pb-4 min-h-0 overflow-y-auto overscroll-contain"
          >
            {kind === 'system' ? <SystemPanel key={`system|${convId}`} ctl={ctl} /> : <ParamsPanel key={`params|${convId}`} ctl={ctl} />}
          </div>
        </>
      )}
    </div>
  );
}
