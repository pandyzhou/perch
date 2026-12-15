import type { UserMessage as UserMsg } from '../../../api/types/chat';
import { openLightbox } from '../lightbox/store';
import type { ViewItem } from '../lightbox/types';
import type { ChatController } from './controller';
import { EditForm, UserActions, useEditOf } from './MsgActions';

/**
 * A message of the user (static/chat.js: renderUserMsg): its pictures as thumbnails, its text as it was typed (line breaks kept).
 * Under it the buttons 复制, 编辑, 删除 (`data-slot="user-actions"`, shown on hover or focus); 编辑 turns the whole message into a form
 * (`editing` of the controller's state: the text typed so far is kept when the page is left).
 * A thumbnail opens the enlarged view with the pictures of the message (`openImages`).
 */
/** A click on a thumbnail: the enlarged view with all the pictures of the message, the clicked one first shown (static/chat.js: openImages). */
function openImages(ctl: ChatController, msg: UserMsg, start: number): void {
  const items = (Array.isArray(msg.images) ? msg.images : []).map((im): ViewItem => {
    const src = ctl.runner.fileUrl(im.file);
    const nm = im.name || im.file;
    const item: ViewItem = { src, view: ctl.runner.fileUrl(im.file, 'view'), thumb: ctl.runner.fileUrl(im.file, 'thumb'), name: nm, title: nm, actions: (ctx) => [ctx.link('下载', src, nm)] };
    if (im.w) item.width = im.w;
    if (im.h) item.height = im.h;
    return item;
  });
  openLightbox(items, start);
}

export function UserMessage({ ctl, msg }: { ctl: ChatController; msg: UserMsg }) {
  const imgs = Array.isArray(msg.images) ? msg.images : [];
  const edit = useEditOf(ctl, msg.id);
  if (edit) {
    return (
      <div data-id={msg.id} data-role="user" className="chat-msg chat-user editing min-w-0 flex flex-col items-stretch gap-1">
        <EditForm ctl={ctl} edit={edit} />
      </div>
    );
  }
  return (
    <div data-id={msg.id} data-role="user" className="chat-msg chat-user group/user min-w-0 flex flex-col items-end gap-1">
      <div data-part="bubble" className="chat-bubble max-w-[min(85%,640px)] max-[759px]:max-w-[92%] px-3.5 py-2.5 bg-honey text-on-accent border-3 border-ink shadow-hard-sm [overflow-wrap:anywhere]">
        {imgs.length > 0 && (
          <div className="chat-thumbs flex flex-wrap gap-2 mb-2">
            {imgs.map((im, i) => (
              <div
                key={`${im.file}:${i}`}
                tabIndex={0}
                role="button"
                aria-label={`查看图片 ${im.name || ''}`}
                data-part="thumb"
                onClick={() => { openImages(ctl, msg, i); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openImages(ctl, msg, i); } }}
                className="chat-thumb w-24 h-24 border-3 border-ink bg-card cursor-zoom-in overflow-hidden"
              >
                <img src={ctl.runner.fileUrl(im.file, 'thumb')} alt={im.name || ''} loading="lazy" className="block w-full h-full object-cover" />
              </div>
            ))}
          </div>
        )}
        {msg.text ? <div data-part="utext" className="chat-utext whitespace-pre-wrap [word-break:break-word]">{msg.text}</div> : null}
      </div>
      <UserActions ctl={ctl} msg={msg} />
    </div>
  );
}
