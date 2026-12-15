import { useBusy } from '../../../../lib/busy';
import { reviewView, stageStateOf } from '../../../../lib/page';
import { Button } from '../../../../ui';
import { ModeTag } from '../../library/ModeTag';
import type { GenController } from '../controller';
import { useSide } from './useSide';

/**
 * The verdict box under a waiting file (static/components.js: review): which mode made it, where it stands among the waiting ones, and
 * 放入素材库 / 丢弃 for the file on the stage, 全部放入素材库 for all of them. Each button is off while its own request runs.
 */
export function Review({ ctl }: { ctl: GenController }) {
  const { kind, st } = useSide(ctl);
  const keep = useBusy();
  const drop = useBusy();
  const all = useBusy();
  const page = ctl.page;
  const v = reviewView(kind, st, page.modeById);
  // what the stage shows at the click (a redraw may come between the render and the press)
  const shown = () => { const s = stageStateOf(page.waitingItems(), page.jobs(), page.selected()); return s.item ? [s.item] : []; };
  return (
    <div data-part="review" hidden={!v.visible} className="gen-review mt-[18px] pt-3 px-3.5 pb-4 bg-card border-3 border-ink shadow-[4px_4px_0_var(--honey)]">
      <div data-part="review-info" className="gen-review-info flex items-center flex-wrap gap-2 mb-3 text-[14px]">
        {v.tag && <ModeTag tag={v.tag} />}
        <strong data-part="review-count">{v.count}</strong>
        <span data-part="review-note" className="muted small text-muted font-bold text-[12px]">{v.note}</span>
      </div>
      <div data-part="review-actions" className="gen-review-actions flex items-center flex-wrap gap-3.5">
        <Button variant="primary" data-act="keep" disabled={keep.busy} className="flex-[1_1_150px] px-5! py-3! text-[15px]!" onClick={() => { void keep.run(() => page.decide(shown(), true)); }}>
          放入素材库
        </Button>
        <Button data-act="drop" disabled={drop.busy} className="flex-none" onClick={() => { void drop.run(() => page.decide(shown(), false)); }}>
          丢弃
        </Button>
        <Button
          small
          ghost
          data-act="keep-all"
          hidden={!v.allVisible}
          disabled={all.busy}
          className="gen-keep-all ml-auto"
          onClick={() => { void all.run(() => page.decide(page.waitingItems(), true)); }}
        >
          {v.allLabel || '全部放入素材库'}
        </Button>
      </div>
    </div>
  );
}
