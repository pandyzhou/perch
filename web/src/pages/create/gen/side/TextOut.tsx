import { textOf } from '../../../../lib/page';
import type { GenController } from '../controller';
import { useSide } from './useSide';

/** The text a job made, under the stage (static/components.js: textOut): the picked waiting file's job, else the running one; hidden when it has none. */
export function TextOut({ ctl, output }: { ctl: GenController; output: { id: string; label?: string } }) {
  const { st } = useSide(ctl);
  const text = textOf(st, output.id);
  return (
    <div data-part="text-out" data-output={output.id} hidden={!text} className="gen-enhanced mt-[18px] px-3 py-2.5 bg-card border-3 border-ink">
      <span className="gen-label block mb-1.5 text-[12px] tracking-[.06em]">{output.label || output.id}</span>
      <p className="m-0 max-h-[150px] overflow-auto text-[12px] font-semibold leading-[1.6] whitespace-pre-wrap">{text}</p>
    </div>
  );
}
