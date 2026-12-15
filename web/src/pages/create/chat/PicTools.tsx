import { useRef, type ClipboardEvent, type DragEvent } from 'react';
import { useStore } from 'zustand';
import { NO_VISION, isPicFile } from '../../../lib/chatextras';
import { Button } from '../../../ui';
import type { ChatController } from './controller';

/**
 * The picture buttons of the box (static/chat.js: buildPicTools): 图片 opens the file chooser (PNG, JPEG, WebP, GIF, several at once), 从素材库选
 * is the 素材库's picker (`ctl.extras.pickFromLibrary`). Both are off, with the reason as their title, while the model says it cannot see.
 */
export function PicTools({ ctl }: { ctl: ChatController }) {
  const caps = useStore(ctl.store, (s) => s.caps);
  const file = useRef<HTMLInputElement>(null);
  const off = caps.state === 'ok' && !!caps.data && caps.data.vision === false;
  return (
    <>
      <Button small ghost data-act="pic-add" disabled={off} title={off ? NO_VISION : ''} onClick={() => file.current?.click()}>图片</Button>
      <Button small ghost data-act="pic-lib" disabled={off} title={off ? NO_VISION : ''} onClick={() => ctl.extras.pickFromLibrary()}>从素材库选</Button>
      <input
        ref={file}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif"
        data-part="file"
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = Array.from(e.target.files || []);
          e.target.value = '';
          ctl.extras.addFiles(list);
        }}
      />
    </>
  );
}

const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

/**
 * Paste (Ctrl+V of a picture) and drop on the box or the thread: what each element takes as props (the old page listened on both with
 * native events). A drag over them draws the dashed frame round the box (`dropping`).
 */
export function picDropProps(ctl: ChatController): {
  onDragOver: (e: DragEvent<HTMLElement>) => void;
  onDragLeave: (e: DragEvent<HTMLElement>) => void;
  onDrop: (e: DragEvent<HTMLElement>) => void;
} {
  const ex = ctl.extras;
  return {
    onDragOver: (e) => { if (hasFiles(e)) { e.preventDefault(); ex.setDropping(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) ex.setDropping(false); },
    onDrop: (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      ex.setDropping(false);
      ex.addFiles(Array.from(e.dataTransfer.files || []));
    },
  };
}

/** A paste of pictures into the box: the pictures are taken, a paste of text goes on as it was. */
export function onPastePics(ctl: ChatController, e: ClipboardEvent<HTMLElement>): void {
  const files = Array.from(e.clipboardData?.files || []).filter(isPicFile);
  if (!files.length) return;
  e.preventDefault();
  ctl.extras.addFiles(files, { pasted: true });
}
