import { useStore } from 'zustand';
import { noVisionNote } from '../../../lib/chatextras';
import { cx } from '../../../lib/cx';
import { libThumb } from '../../../lib/http/liburl';
import type { ChatController } from './controller';

/**
 * The pictures waiting in the box (data-slot="attach", static/chat.js: renderAttach): a thumbnail of each (the local file while it uploads, else the
 * library's thumbnail) with a × to take it out, a
 * spinner over one that is still uploading, and under them, when the model cannot see, a line that says so. Hidden without pictures.
 */
export function AttachRow({ ctl }: { ctl: ChatController }) {
  const attach = useStore(ctl.store, (s) => s.attach);
  const caps = useStore(ctl.store, (s) => s.caps);
  const off = caps.state === 'ok' && !!caps.data && caps.data.vision === false;
  return (
    <div data-slot="attach" hidden={!attach.length} className="chat-attach flex flex-wrap gap-2 items-start">
      {attach.map((a) => (
        <div
          key={a.id}
          data-part="pic"
          data-name={a.name}
          data-lib={a.lib || undefined}
          data-uploading={a.uploading ? 'true' : undefined}
          className="chat-pic relative flex-none w-16 h-16 max-[759px]:w-14 max-[759px]:h-14 border-3 border-ink bg-paper"
        >
          <img src={a.url || libThumb(a.lib, a.mtime)} alt={a.name} title={a.name} className={cx('block w-full h-full object-cover', a.uploading && 'opacity-55')} />
          {a.uploading && (
            <span
              data-part="pic-spin"
              title="正在上传…"
              className="chat-spin absolute left-1/2 top-1/2 w-[22px] h-[22px] -mt-[11px] -ml-[11px] border-3 border-ink border-t-transparent rounded-full [animation:chat-spin_.8s_linear_infinite]"
            />
          )}
          <button
            type="button"
            title="去掉这张图片"
            aria-label={`去掉图片 ${a.name}`}
            data-act="pic-remove"
            onClick={() => ctl.extras.removePic(a.id)}
            className={cx(
              'chat-pic-x absolute -top-[9px] -right-[9px] w-[22px] h-[22px] p-0 flex items-center justify-center',
              'font-black text-[15px] leading-none tracking-[.06em] text-on-strong bg-coral border-2 border-ink rounded-none shadow-none cursor-pointer',
              'transition-[background-color,color] duration-150 hover:bg-honey hover:text-on-accent',
            )}
          >
            ×
          </button>
        </div>
      ))}
      {attach.length > 0 && off && <div data-part="attach-note" className="chat-attach-note self-center text-[12px] text-error-text">{noVisionNote}</div>}
    </div>
  );
}
