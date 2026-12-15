import { libThumb } from '../../../lib/http/liburl';
import { libCardTitle, libFacts, libViewItem, type LibItem } from '../../../lib/library';
import { useLibrary } from '../../../store/library';
import { openLightbox } from '../lightbox/store';
import type { ModeTagView } from '../hooks';
import { CardShell } from './CardShell';
import { usePluginName, viewDeps } from './deps';
import { ModeTag } from './ModeTag';

/** A click on a picture opens the enlarged view with all the loaded pictures beside it (not while choosing several). */
function openImage(path: string): void {
  const s = useLibrary.getState();
  if (s.selecting) return;
  const images = s.list.items.filter((it) => it.kind === 'image');
  const i = images.findIndex((it) => it.path === path);
  if (i < 0) return;
  const deps = viewDeps();
  openLightbox(images.map((it) => libViewItem(it, deps)), i);
}

/** The card of a picture: its thumbnail as a button, with the tag of the mode that made it. */
export function ImageCard({ it, tag, selecting, selected }: { it: LibItem; tag: ModeTagView | null; selecting: boolean; selected: boolean }) {
  const pluginName = usePluginName(it.plugin);
  return (
    <CardShell it={it} selecting={selecting} selected={selected}>
      <button
        type="button"
        data-part="lib-thumb"
        title={libCardTitle(it, libFacts(it, pluginName, Date.now()))}
        onClick={() => { openImage(it.path); }}
        className={[
          'gen-thumb lib-thumb relative block w-full p-0 aspect-square overflow-hidden bg-paper border-3 border-ink rounded-none cursor-pointer',
          'shadow-[4px_4px_0_var(--shadow-ink)] transition-[background-color,color,box-shadow,translate] duration-150',
          'hover:bg-paper hover:text-ink hover:shadow-[6px_6px_0_var(--coral)] hover:-translate-x-0.5 hover:-translate-y-0.5',
          'active:translate-x-1 active:translate-y-1 active:shadow-none',
        ].join(' ')}
      >
        <img
          loading="lazy"
          decoding="async"
          alt={it.params?.prompt ? it.params.prompt.slice(0, 80) : it.name}
          src={libThumb(it.path, it.mtime)}
          className="block w-full h-full object-cover"
        />
        {tag && <ModeTag tag={tag} className="absolute left-1.5 top-1.5" />}
      </button>
    </CardShell>
  );
}
