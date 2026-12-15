import { useStore } from 'zustand';
import { PageForm } from '../form/PageForm';
import type { ChatController } from './controller';

/**
 * The parameters panel's content (static/chat.js: buildParamsPanel): the page's inputs for the conversation shown (or the one about to be
 * made), the 高级设置 details open, and 恢复默认参数. A change goes straight into the conversation's `params` (saved 800 ms later).
 */
export function ParamsPanel({ ctl }: { ctl: ChatController }) {
  const ex = ctl.extras;
  useStore(ctl.store, (s) => s.conv);
  useStore(ctl.store, (s) => s.newParams);
  useStore(ctl.store, (s) => s.spec);
  useStore(ex.store, (s) => s.rev);
  return (
    <>
      <p data-part="drawer-note" className="chat-drawer-note muted small m-0 text-[12px] font-bold text-muted">参数跟着这个对话保存；改了以后，下一条消息就用新的。</p>
      <PageForm page={ctl.page} modeId="chat" values={ex.paramValues()} onChange={(id, v) => ex.changeParam(id, v)} onReset={() => ex.resetParams()} />
    </>
  );
}
