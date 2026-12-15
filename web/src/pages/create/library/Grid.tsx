import { libEmptyText, libSigOf } from '../../../lib/library';
import { useLibrary } from '../../../store/library';
import { pageHooks, useHooksRev, type ModeTagView } from '../hooks';
import { FileCard } from './FileCard';
import { ImageCard } from './ImageCard';
import { SoundCard } from './SoundCard';

const tagSig = (t: ModeTagView | null): string => (t ? `c-${t.color}|${t.label}` : '');

/**
 * The cards. They keep their element across reloads (the key is the path and the card's signature): a picture, video or file card is made
 * again when its signature changes (the file, its settings, the mode tag the plugin pages give); a sound's words change in place.
 */
export function Grid() {
  const items = useLibrary((s) => s.list.items);
  const loading = useLibrary((s) => s.list.loading);
  const loaded = useLibrary((s) => s.list.loaded);
  const selecting = useLibrary((s) => s.selecting);
  const selected = useLibrary((s) => s.selected);
  const section = useLibrary((s) => s.section);
  const kind = useLibrary((s) => s.kind);
  const plugin = useLibrary((s) => s.plugin);
  const mine = useLibrary((s) => s.mine);
  // the mode tag comes from the plugin pages, which appear with the plugins
  useHooksRev((s) => s.n);
  return (
    <div
      id="lib-grid"
      data-part="lib-grid"
      data-selecting={selecting ? 'true' : undefined}
      data-loading={loading ? 'true' : undefined}
      className="lib-grid grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-[18px] [grid-auto-flow:dense] max-[640px]:grid-cols-[repeat(auto-fill,minmax(128px,1fr))] max-[640px]:gap-3.5"
    >
      {items.map((it) => {
        const tag = it.params ? pageHooks().modeTag(it) : null;
        const key = `${it.path}|${libSigOf(it, tagSig(tag))}`;
        const on = selected.has(it.path);
        if (it.kind === 'image') return <ImageCard key={key} it={it} tag={tag} selecting={selecting} selected={on} />;
        if (it.kind === 'audio') return <SoundCard key={key} it={it} tag={tag} selecting={selecting} selected={on} />;
        return <FileCard key={key} it={it} selecting={selecting} selected={on} />;
      })}
      {!items.length && (
        <p data-part="lib-empty" className="muted small gen-empty lib-empty col-span-full m-0 text-muted font-bold text-[12px]">
          {libEmptyText({ section, kind, plugin, mine }, loading, loaded)}
        </p>
      )}
    </div>
  );
}
