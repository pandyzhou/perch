import { libFile } from '../../../lib/http/liburl';
import { deleteQuestion, libCardTitle, libExt, libFacts, type LibItem } from '../../../lib/library';
import { useBusy } from '../../../lib/busy';
import { confirmDialog } from '../../../store/dialogs';
import { libDeleteNow } from '../../../store/library';
import { Button } from '../../../ui';
import { CardShell } from './CardShell';
import { usePluginName } from './deps';
import { ACTIONS, DL_LINK } from './styles';

/** The card of a video or another file: the player or the extension, the name, the facts, 下载 and 删除. */
export function FileCard({ it, selecting, selected }: { it: LibItem; selecting: boolean; selected: boolean }) {
  const pluginName = usePluginName(it.plugin);
  const del = useBusy();
  const facts = libFacts(it, pluginName, Date.now());
  return (
    <CardShell it={it} selecting={selecting} selected={selected}>
      {it.kind === 'video' ? (
        <video data-part="lib-video" controls preload="metadata" src={libFile(it.path, it.mtime)} className="lib-video block w-full aspect-video bg-black border-2 border-ink" />
      ) : (
        <span data-part="lib-ext" className="lib-ext self-start mt-0.5 mb-1 px-2 py-0.5 text-[13px] font-black bg-ink text-card -rotate-2">{libExt(it.name)}</span>
      )}
      <span
        data-part="lib-name"
        title={libCardTitle(it, facts)}
        className="lib-name text-[13px] leading-[1.35] break-all line-clamp-2"
      >
        {it.name}
      </span>
      <span data-part="lib-facts" className="lib-facts text-muted font-bold text-[12px] [word-break:break-word]">{facts}</span>
      <div data-part="lib-actions" className={ACTIONS}>
        <a className={DL_LINK} href={libFile(it.path, it.mtime)} download={it.name}>下载</a>
        <Button
          small
          ghost
          disabled={del.busy}
          onClick={() => {
            void del.run(async () => {
              if (!(await confirmDialog(deleteQuestion(it.name), { okText: '删除' }))) return;
              await libDeleteNow([it.path]);
            });
          }}
        >
          删除
        </Button>
      </div>
    </CardShell>
  );
}
