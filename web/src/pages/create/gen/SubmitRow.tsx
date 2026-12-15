import { useStore } from 'zustand';
import { submitLabel } from '../../../lib/genpage';
import { usePanel } from '../../../store/panel';
import { Button } from '../../../ui';
import type { GenController } from './controller';

/**
 * The submit button and the hint line under it (static/components.js: PageParts.submit, and what pagegen.js adds in updateSubmit): the button's words
 * come from the count and `spec.submit`; it is off while the machine does not run the plugin, while a submit is on its way, when build.js
 * is broken and when the plugin is a placeholder. The line says the progress text while submitting, else the hint.
 */
export function SubmitRow({ ctl }: { ctl: GenController }) {
  usePanel((s) => s.machines);
  usePanel((s) => s.plugins);
  const spec = useStore(ctl.store, (s) => s.spec);
  const hint = useStore(ctl.store, (s) => s.hint);
  const submitHint = useStore(ctl.store, (s) => s.submitHint);
  useStore(ctl.store, (s) => s.build);
  useStore(ctl.store, (s) => s.submitting);
  useStore(ctl.store, (s) => s.busy);
  useStore(ctl.store, (s) => s.forms);
  useStore(ctl.store, (s) => s.formRev);
  useStore(ctl.store, (s) => s.barRev);
  const page = ctl.page;
  const submitting = page.submitting();
  const disabled = !page.ready() || submitting || ctl.buildBroken() || !!ctl.placeholder();
  return (
    <div data-part="submit" className="gen-submit flex items-center gap-4 flex-wrap">
      <Button
        type="submit"
        variant="primary"
        data-part="submit-button"
        disabled={disabled}
        className="min-w-[160px] px-[26px]! py-3.5! text-[16px]!"
      >
        {submitLabel(spec, page.count())}
      </Button>
      <span data-part="hint" className="gen-hint muted text-muted font-bold text-[12px] flex-1 min-w-[200px]">{submitting ? submitHint : hint}</span>
    </div>
  );
}
