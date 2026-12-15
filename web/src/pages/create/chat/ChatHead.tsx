import { useStore } from 'zustand';
import { NEW_TITLE, headFacts } from '../../../lib/chatview';
import { cx } from '../../../lib/cx';
import { modeInputs } from '../../../lib/page';
import { Button } from '../../../ui';
import { RenameInput } from './ChatList';
import type { ChatController } from './controller';
import { openMenu, type MenuItem } from './menuState';
import { ibtnSize, plain } from './styles';

interface HeadAction {
  id: string;
  label: string;
  danger?: boolean;
  show?: boolean;
  run: () => void;
}

/**
 * The header (data-part="head"): the 对话 button of the phone, the title with ✎, the model and the context the last round used, the row
 * of actions (on a phone they are in ⋯). 系统提示词 and 参数 open the panel (Drawer); 导出 downloads the conversation (`ctl.downloadExport`).
 */
export function ChatHead({ ctl }: { ctl: ChatController }) {
  const conv = useStore(ctl.store, (s) => s.conv);
  const caps = useStore(ctl.store, (s) => s.caps);
  const rename = useStore(ctl.store, (s) => s.rename);
  const spec = useStore(ctl.store, (s) => s.spec);
  useStore(ctl.store, (s) => s.rev);
  const facts = headFacts(conv, caps.state === 'ok' ? caps.data : null);
  const hasParams = modeInputs(spec, 'chat').length > 0;
  const actions: HeadAction[] = [
    { id: 'system', label: '系统提示词', run: () => ctl.extras.togglePanel('system') },
    { id: 'params', label: '参数', show: hasParams, run: () => ctl.extras.togglePanel('params') },
    { id: 'export', label: '导出', show: !!conv, run: () => { if (conv) ctl.downloadExport(conv.id); } },
    { id: 'api', label: 'API', run: () => ctl.openApi() },
    { id: 'delete', label: '删除', danger: true, show: !!conv, run: () => { if (conv) void ctl.deleteConversation(conv.id, conv.title); } },
  ].filter((a: HeadAction) => a.show !== false);
  const renamingHere = !!rename && rename.where === 'head' && !!conv && rename.id === conv.id;
  return (
    <div data-part="head" className="chat-head flex items-center gap-2.5 px-3 py-2.5 max-[759px]:px-2.5 max-[759px]:py-2 border-b-3 border-ink min-w-0">
      <Button
        small
        ghost
        data-act="list"
        onClick={() => ctl.toggleDrawer()}
        className="chat-listbtn hidden max-[759px]:inline-flex max-[759px]:items-center max-[759px]:justify-center max-[759px]:flex-none"
      >
        对话
      </Button>
      <div className="chat-head-main flex-1 min-w-0">
        <div className="chat-title-row flex items-center gap-1 min-w-0">
          {renamingHere ? (
            <RenameInput ctl={ctl} head />
          ) : (
            <>
              <span data-part="title" className="chat-title text-[17px] font-black overflow-hidden text-ellipsis whitespace-nowrap">{conv ? conv.title : NEW_TITLE}</span>
              {conv && (
                <button
                  type="button"
                  title="改名"
                  aria-label="改名"
                  data-act="rename"
                  onClick={() => ctl.startRename('head', conv.id, conv.title)}
                  className={cx('chat-plain chat-ibtn', plain, ibtnSize)}
                >
                  ✎
                </button>
              )}
            </>
          )}
        </div>
        <div className="chat-sub flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted min-h-[18px]">
          {facts.model && <span data-part="model" className="chat-model">{facts.model}</span>}
          {facts.ctx && (
            <span
              data-part="ctx"
              title="上一轮用掉的上下文"
              className={cx('chat-ctx px-1.5 border-2 border-ink', facts.ctx.hot ? 'hot bg-honey text-on-accent' : 'bg-paper text-ink')}
            >
              {facts.ctx.text}
            </span>
          )}
        </div>
      </div>
      <div data-part="head-actions" className="chat-head-actions flex flex-wrap gap-2 justify-end max-[759px]:hidden">
        {actions.map((a) => (
          <Button key={a.id} small ghost={!a.danger} variant={a.danger ? 'danger' : 'default'} data-act={a.id} onClick={a.run}>
            {a.label}
          </Button>
        ))}
      </div>
      <button
        type="button"
        title="更多"
        aria-label="更多"
        data-act="head-menu"
        onClick={(e) => {
          const items: MenuItem[] = [
            { label: '改名', act: 'rename', show: !!conv, run: () => { if (conv) ctl.startRename('head', conv.id, conv.title); } },
            ...actions.map((a) => ({ label: a.label, act: a.id, danger: a.danger, run: a.run })),
          ];
          openMenu(ctl.id, e.currentTarget, items);
        }}
        className={cx('chat-plain chat-ibtn chat-more', plain, ibtnSize, 'hidden max-[759px]:inline-flex max-[759px]:items-center max-[759px]:justify-center')}
      >
        ⋯
      </button>
    </div>
  );
}
