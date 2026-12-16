import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import type { Plugin } from '../../../api/types';
import { cx } from '../../../lib/cx';
import '../../../lib/markdown/markdown.css';
import { Card, CardTitle } from '../../../ui';
import { MachineBar, MachineNote } from '../MachineBar';
import { ChatHead } from './ChatHead';
import { ChatList } from './ChatList';
import { Composer } from './Composer';
import { ACTIVATE_MS, ensureChatController } from './controller';
import { ChatMenu } from './Menu';
import { Thread } from './Thread';

/**
 * A chat plugin's page in 创作 (static/chat.js: chatPage, buildDom): a card with the machine bar in its head, the note about the
 * machine under it, and the frame of the page, the conversation list on the left (a drawer on a phone) and the conversation on the right.
 *
 * What the page holds lives in the plugin's controller (controller.ts), not here, and 创作 keeps this component mounted once it was shown
 * (hidden when another sub-page is on, as the old page hid its elements): the text in the box, the thread's scroll, a title being
 * typed and what was read stay as they were.
 *
 * `shown`: this sub-page is the one on screen (of the 创作 tab). `active`: the 创作 tab is on screen; the page then looks again at its
 * machine and model every 30 s (pagegen.js: TICK_MS), and when the tab opens.
 */
export function ChatPage({ plugin, shown, active }: { plugin: Plugin; shown: boolean; active: boolean }) {
  const [ctl] = useState(() => ensureChatController(plugin));
  const machine = useStore(ctl.store, (s) => s.machine);
  const spec = useStore(ctl.store, (s) => s.spec);
  const listOpen = useStore(ctl.store, (s) => s.listOpen);
  useStore(ctl.store, (s) => s.panelRev);

  useEffect(() => {
    ctl.setShown(shown);
  }, [ctl, shown]);

  useEffect(() => {
    if (!active) return undefined;
    ctl.pick();
    ctl.activate();
    const t = setInterval(() => ctl.activate(), ACTIVATE_MS);
    return () => clearInterval(t);
  }, [ctl, active]);

  // Hidden pages stay mounted. setShown(false) already flushed their edits.
  useEffect(() => {
    if (!shown) return undefined;
    const onUnload = (): void => ctl.saveNow();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [ctl, shown]);

  const title = (typeof spec.title === 'string' && spec.title) || ctl.name();
  return (
    <div data-part="page" data-plugin={ctl.id} hidden={!shown} className="gen-page chat-page">
      <Card data-plugin={ctl.id} className="gen-card chat-card p-[18px]! max-[759px]:p-2.5!">
        <div data-part="card-head" className="flex flex-wrap items-center justify-between gap-3 mb-3.5 max-[759px]:gap-2 max-[759px]:mb-2">
          <CardTitle flush className="max-[759px]:hidden">{title}</CardTitle>
          <MachineBar page={ctl.page} machineKey={machine} fit />
        </div>
        <MachineNote page={ctl.page} machineKey={machine} className="mb-[18px] max-[759px]:mb-2.5" />
        <div
          data-part="main"
          className={cx(
            'chat-main relative grid grid-cols-[260px_minmax(0,1fr)] h-[clamp(480px,calc(100dvh_-_290px),920px)] min-h-0 overflow-hidden border-3 border-ink bg-card',
            'max-[759px]:grid-cols-[minmax(0,1fr)] max-[759px]:h-[clamp(420px,calc(100dvh_-_250px),900px)]',
            listOpen && 'list-open',
          )}
        >
          <ChatList ctl={ctl} />
          <div className="chat-conv relative flex flex-col min-w-0 min-h-0">
            <ChatHead ctl={ctl} />
            <Thread ctl={ctl} shown={shown} />
            <Composer ctl={ctl} shown={shown} />
          </div>
          <div
            onClick={() => ctl.toggleDrawer(false)}
            className={cx('chat-scrim hidden', listOpen && 'max-[759px]:block max-[759px]:absolute max-[759px]:inset-0 max-[759px]:z-20 max-[759px]:bg-veil')}
          />
        </div>
      </Card>
      <ChatMenu owner={ctl.id} />
    </div>
  );
}
