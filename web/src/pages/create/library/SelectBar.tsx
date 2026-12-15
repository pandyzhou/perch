import { useBusy } from '../../../lib/busy';
import { libDeleteSelected, libSelectAll, libSetSelecting, useLibrary } from '../../../store/library';
import { Button } from '../../../ui';

/** The bar of the multiple choice: how many are chosen, 全选已加载的, 删除选中的, 完成. */
export function SelectBar() {
  const selecting = useLibrary((s) => s.selecting);
  const count = useLibrary((s) => s.selected.size);
  const del = useBusy();
  return (
    <div
      id="lib-selbar"
      data-part="lib-selbar"
      hidden={!selecting}
      className="lib-selbar flex flex-wrap items-center gap-x-3.5 gap-y-2.5 mb-[18px] px-3.5 py-2.5 bg-honey text-on-accent border-3 border-ink shadow-[4px_4px_0_var(--shadow-ink)]"
    >
      <span id="lib-sel-count">{`已选 ${count} 个`}</span>
      <Button small ghost id="btn-lib-sel-all" onClick={libSelectAll}>全选已加载的</Button>
      <Button small variant="danger" id="btn-lib-sel-delete" disabled={!count || del.busy} onClick={() => { void del.run(libDeleteSelected); }}>删除选中的</Button>
      <Button small id="btn-lib-sel-done" onClick={() => { libSetSelecting(false); }}>完成</Button>
    </div>
  );
}
