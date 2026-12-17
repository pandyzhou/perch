import { useBusy } from '../../../lib/busy';
import { libDeleteSelected, libDownloadSelected, libSelectAll, libSetSelecting, useLibrary } from '../../../store/library';
import { Button } from '../../../ui';

/** Selection spans pages. Deletion includes all kinds, ZIP downloads only images. */
export function SelectBar() {
  const selecting = useLibrary((s) => s.selecting);
  const selected = useLibrary((s) => s.selected);
  const count = selected.size;
  const images = Array.from(selected.values()).filter((it) => it.kind === 'image').length;
  const packing = useLibrary((s) => s.packing);
  const del = useBusy();
  return (
    <div
      id="lib-selbar"
      data-part="lib-selbar"
      hidden={!selecting}
      className="lib-selbar sticky top-2 z-10 flex flex-wrap items-center gap-x-3.5 gap-y-2.5 mb-[18px] px-3.5 py-2.5 bg-honey text-on-accent border-3 border-ink shadow-[4px_4px_0_var(--shadow-ink)]"
    >
      <span id="lib-sel-count">{`已选 ${count} 个`}</span>
      <Button small ghost id="btn-lib-sel-all" onClick={libSelectAll}>全选本页</Button>
      <Button small variant="primary" id="btn-lib-sel-download" disabled={!images || !!packing || del.busy} onClick={() => { void libDownloadSelected(); }}>
        {packing || (images ? `打包下载图片（${images} 张）` : '打包下载图片')}
      </Button>
      <Button small variant="danger" id="btn-lib-sel-delete" disabled={!count || del.busy || !!packing} onClick={() => { void del.run(libDeleteSelected); }}>删除选中的</Button>
      <Button small id="btn-lib-sel-done" onClick={() => { libSetSelecting(false); }}>完成</Button>
    </div>
  );
}
