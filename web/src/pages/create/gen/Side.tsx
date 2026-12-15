import { useStore } from 'zustand';
import { cx } from '../../../lib/cx';
import type { GenController } from './controller';
import { Jobs } from './side/Jobs';
import { Review } from './side/Review';
import { Stage } from './side/Stage';
import { Strip } from './side/Strip';
import { TextOut } from './side/TextOut';

/**
 * The right-hand column of the page (the old `.gen-side`, static/pagegen.js: the column built in buildDom and drawn by drawSide): the stage, the strip of
 * waiting files, the verdict box, the texts a job made and the list 「本次任务」, in that order. Each part reads the controller's `sideRev` (every old
 * `drawSide()` and `jobChanged`), the pick and the preview, and the page's `jobs()` / `waitingItems()`. It sits under the form in the simple layout
 * and on a narrow screen.
 */
export function Side({ ctl }: { ctl: GenController }) {
  const simple = useStore(ctl.store, (s) => s.spec.layout === 'simple');
  const outputs = useStore(ctl.store, (s) => s.spec.outputs);
  const texts = outputs.filter((o) => o['type'] === 'text');
  return (
    <div data-part="side" className={cx('gen-side sticky top-4 max-[1000px]:static', simple && 'static! mt-7')}>
      <Stage ctl={ctl} />
      <Strip ctl={ctl} />
      <Review ctl={ctl} />
      {texts.map((o) => (
        <TextOut key={String(o['id'])} ctl={ctl} output={{ id: String(o['id']), label: typeof o['label'] === 'string' ? o['label'] : '' }} />
      ))}
      <Jobs ctl={ctl} />
    </div>
  );
}
