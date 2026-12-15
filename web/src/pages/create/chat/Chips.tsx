import { useEffect } from 'react';
import { useStore } from 'zustand';
import { presetOn } from '../../../lib/chatextras';
import { cx } from '../../../lib/cx';
import type { ChatController } from './controller';

/**
 * The presets of the system prompt as chips in the empty state (data-slot="chips", static/chat.js: renderEmpty, fillChips): a click puts
 * the preset into the system prompt of the conversation to come. The list is asked for the first time an empty state is drawn.
 */
export function Chips({ ctl }: { ctl: ChatController }) {
  const ex = ctl.extras;
  const items = useStore(ex.store, (s) => s.presets.items);
  useStore(ctl.store, (s) => s.conv);
  useStore(ctl.store, (s) => s.newSystem);
  useStore(ex.store, (s) => s.rev);
  useEffect(() => { ex.ensurePresets(false); }, [ex]);
  const sys = ex.sysOf();
  return (
    <div data-slot="chips" className="chat-chips flex flex-wrap justify-center gap-2 empty:hidden">
      {items.map((pr) => (
        <button
          key={pr.id}
          type="button"
          title={pr.system}
          data-id={pr.id}
          data-act="chip"
          data-on={presetOn(pr, sys) ? 'true' : 'false'}
          onClick={() => ex.applyPreset(pr)}
          className={cx(
            'chat-plain chat-chip max-w-full overflow-hidden text-ellipsis whitespace-nowrap px-3.5 py-1.5 bg-card border-3 border-ink shadow-hard-sm',
            'font-bold text-[13px] leading-[1.2] tracking-[0] text-ink rounded-none cursor-pointer transition-[background-color,color,box-shadow] duration-150',
            'enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-none',
            'data-[on=true]:bg-honey data-[on=true]:text-on-accent',
          )}
        >
          {pr.name}
        </button>
      ))}
    </div>
  );
}
