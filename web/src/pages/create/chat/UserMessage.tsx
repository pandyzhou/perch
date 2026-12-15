import type { UserMessage as UserMsg } from '../../../api/types/chat';
import type { ChatController } from './controller';

/**
 * A message of the user (static/chat.js: renderUserMsg): its pictures as thumbnails, its text as it was typed (line breaks kept).
 * The buttons under it (复制, 编辑, 删除 and the edit form) are F3b: they go into `data-slot="user-actions"`, empty so far.
 * A thumbnail is to open the enlarged view (not moved over): it says so.
 */
export function UserMessage({ ctl, msg }: { ctl: ChatController; msg: UserMsg }) {
  const imgs = Array.isArray(msg.images) ? msg.images : [];
  return (
    <div data-id={msg.id} data-role="user" className="chat-msg chat-user min-w-0 flex flex-col items-end gap-1">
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
                onClick={() => ctl.notMoved()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctl.notMoved(); } }}
                className="chat-thumb w-24 h-24 border-3 border-ink bg-card cursor-zoom-in overflow-hidden"
              >
                <img src={ctl.runner.fileUrl(im.file, 'thumb')} alt={im.name || ''} loading="lazy" className="block w-full h-full object-cover" />
              </div>
            ))}
          </div>
        )}
        {msg.text ? <div data-part="utext" className="chat-utext whitespace-pre-wrap [word-break:break-word]">{msg.text}</div> : null}
      </div>
      {/* F3b: 复制, 编辑, 删除 */}
      <div data-slot="user-actions" className="chat-user-actions flex gap-1.5 min-h-0 empty:hidden" />
    </div>
  );
}
